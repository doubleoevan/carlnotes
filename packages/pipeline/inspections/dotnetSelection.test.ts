// the .NET selection tests: build output, generated code, the designer files that only link code, and folders that are
// namespaces
import { describe, expect, test } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { toInspectableFiles } from "./inspectableFiles"
import { isInspectionSupportPath, selectInspectionFiles } from "./inspectionFilePriority"
import type { RepositoryTreeEntry } from "./repositoryReader"
import {
	expectSelectedPaths,
	measureTestTree,
	SOURCE_KINDS,
	toSelectedPaths,
	toTestTreeEntries,
} from "./repositoryTreeTestFixtures"

describe("what a .NET build and its tools write", () => {
	test("leaves out bin and obj beside a project file alone", async () => {
		const outputPaths = ["src/Api/obj/project.assets.json", "src/Api/bin/Release/net10.0/appsettings.json"]
		const filePaths = ["src/Api/Api.csproj", ...outputPaths, "src/Api/Visits.cs"]
		expectSelectedPaths(filePaths, ["src/Api/Api.csproj", "src/Api/Visits.cs"])
		// the report counts the files that the rule leaves out
		expect((await measureTestTree("performance", filePaths)).skipCounts).toEqual({ generated: 2 })

		// a bin folder with no .NET project beside it holds scripts
		expectSelectedPaths(
			["package.json", "bin/release.ts", "tools/bin/deploy.ts"],
			["package.json", "bin/release.ts", "tools/bin/deploy.ts"],
		)
	})

	test("leaves out C# code below bin and obj in any folder", () => {
		const outputPaths = ["old/obj/Debug/AssemblyInfo.cs", "bin/Debug/Copied.cs"]
		expectSelectedPaths(outputPaths, [])
		expect(outputPaths.map(inspectionPathExclusion)).toEqual(["generated", "generated"])
	})

	test("leaves out generated code by its name in any letter case", () => {
		const generatedPaths = [
			"src/Desk/Properties/Resources.Designer.cs",
			"src/Desk/Form1.designer.cs",
			"src/Api/Visit.g.cs",
			"src/Desk/App.g.i.cs",
			"src/Api/Client.Generated.cs",
			"src/Api/Migrations/ClinicContextModelSnapshot.cs",
			"src/Api/Data/ClinicDbModelSnapshot.cs",
			"src/Api/Migrations/ClinicModelSnapshot.cs",
		]
		expectSelectedPaths(generatedPaths, [])
		expect(generatedPaths.map(inspectionPathExclusion)).toEqual(generatedPaths.map(() => "generated"))

		// a written migration, a class of the same kind of name and a part of a name stay
		const writtenPaths = [
			"src/Api/Migrations/20260114_AddVisits.cs",
			"src/Data/ModelSnapshot.cs",
			"src/Cars/CarModelSnapshot.cs",
			"src/Api/Designer.cs",
		]
		expectSelectedPaths(writtenPaths, writtenPaths)
	})

	test("reads project files, settings, pages and windows", () => {
		const filePaths = [
			"Clinic.sln",
			"Clinic.slnx",
			"Directory.Build.props",
			"nuget.config",
			"src/Api/Api.csproj",
			"src/Api/Pages/Index.cshtml",
			"src/Api/Visits.razor",
			"src/Api/build/Api.targets",
			"src/Desk/MainWindow.xaml",
			"src/Desk/MainView.axaml",
			"src/Old/Search.aspx",
			"src/Old/Web.config",
		]
		for (const inspectionKind of SOURCE_KINDS) {
			expect(toSelectedPaths(inspectionKind, toTestTreeEntries(filePaths))).toEqual(filePaths)
		}

		// Tech Stack reads the files that decide a project's packages and the solutions that build it
		expect(toSelectedPaths("upgrades", toTestTreeEntries(filePaths))).toEqual([
			"Clinic.sln",
			"Clinic.slnx",
			"Directory.Build.props",
			"nuget.config",
			"src/Api/Api.csproj",
			"src/Api/build/Api.targets",
		])
	})
})

describe("the designer files of data models and pages", () => {
	// list the paths of the designer files that a kind keeps for the links
	const toDesignerPaths = (inspectionKind: InspectionKind, treeEntries: RepositoryTreeEntry[]): string[] =>
		toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).designerFiles.map(
			(designerFile) => designerFile.path,
		)

	test.each([
		["LINQ to SQL", "src/Shop/Shop.dbml", "src/Shop/Shop.designer.cs"],
		["the older Entity Framework", "src/Shop/Shop.edmx", "src/Shop/Shop.Designer.cs"],
		["a typed dataset", "src/Shop/Shop.xsd", "src/Shop/shop.designer.cs"],
		["a WebForms page", "src/Shop/Search.aspx", "src/Shop/Search.aspx.designer.cs"],
		["a WebForms control", "src/Shop/Cart.ascx", "src/Shop/Cart.ascx.Designer.cs"],
	])("keeps the classes of %s for the links and out of the inspection", (_name, modelPath, designerPath) => {
		const treeEntries = toTestTreeEntries([modelPath, designerPath, "src/Shop/Orders.cs"])
		for (const inspectionKind of inspectionKinds) {
			const fileSelection = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind })
			expect(fileSelection.designerFiles.map((designerFile) => designerFile.path)).toEqual([designerPath])
			expect(fileSelection.files.map((selectedFile) => selectedFile.path)).not.toContain(designerPath)
			// no price counts it
			expect(fileSelection.inspectableBytes).toBe(fileSelection.files.length * 10)
		}
	})

	test("keeps no other designer file", () => {
		const treeEntries = toTestTreeEntries([
			"src/Desk/Form1.cs",
			"src/Desk/Form1.Designer.cs",
			"src/Desk/Resources.resx",
			"src/Desk/Resources.Designer.cs",
			"src/Api/Migrations/AddVisits.cs",
			"src/Api/Migrations/AddVisits.Designer.cs",
			"src/Shop/Shop.dbml",
			"src/Api/Shop.designer.cs",
		])
		expect(toDesignerPaths("performance", treeEntries)).toEqual([])

		// leave out a file with unknown Git attributes too
		const unknownEntry = { path: "src/Shop/Shop.designer.cs", size: 10, isAttributeScopeMissing: true }
		expect(toDesignerPaths("performance", [...treeEntries, unknownEntry])).toEqual([])
	})

	test("keeps a large designer file up to its own limits", () => {
		const modelPaths = Array.from({ length: 25 }, (_, modelIndex) => `src/Shop/Shop${modelIndex}.dbml`)
		const toDesignerEntries = (fileSize: number): RepositoryTreeEntry[] =>
			modelPaths.map((modelPath) => ({ path: modelPath.replace(".dbml", ".designer.cs"), size: fileSize }))
		const countDesignerPaths = (fileSize: number): number =>
			toDesignerPaths("performance", [...toTestTreeEntries(modelPaths), ...toDesignerEntries(fileSize)]).length

		// one file has at most 1 MB, and all of them together at most 20 MB
		expect(countDesignerPaths(500_000)).toBe(25)
		expect(countDesignerPaths(1_000_000)).toBe(20)
		expect(countDesignerPaths(1_000_001)).toBe(0)
	})

	test("takes the room of its designer files from the size limit of the inspection", () => {
		// fill the limit with source, and give one data model a designer file of 1 MB
		const sourceEntries = Array.from({ length: INSPECTION_SIZE_LIMIT_BYTES / 200_000 }, (_, fileIndex) => ({
			path: `src/Shop/Order${fileIndex}.cs`,
			size: 200_000,
		}))
		const designerEntries = [
			{ path: "src/Shop/Shop.dbml", size: 0 },
			{ path: "src/Shop/Shop.designer.cs", size: 1_000_000 },
		]
		const fileSelection = toInspectableFiles({
			treeEntries: [...sourceEntries, ...designerEntries],
			modulePaths: null,
			inspectionKind: "performance",
		})
		expect(fileSelection.designerFiles).toHaveLength(1)
		expect(fileSelection.inspectableBytes).toBe(INSPECTION_SIZE_LIMIT_BYTES - 1_000_000)
	})

	test("applies the rules of the code beside it", () => {
		// a test project, a sample and a file that Git attributes mark as generated
		const treeEntries = [
			...toTestTreeEntries([
				"tests/Shop.Tests/Shop.dbml",
				"tests/Shop.Tests/Shop.designer.cs",
				"samples/Shop/Shop.dbml",
				"samples/Shop/Shop.designer.cs",
				"src/Shop/Shop.dbml",
			]),
			{ path: "src/Shop/Shop.designer.cs", size: 10, linguistExcluded: true },
		]
		expect(toDesignerPaths("performance", treeEntries)).toEqual([])
		expect(toDesignerPaths("quality", treeEntries)).toEqual(["tests/Shop.Tests/Shop.designer.cs"])
	})

	test("keeps the designer files of the picked module alone", () => {
		const treeEntries = toTestTreeEntries([
			"shop/Shop.dbml",
			"shop/Shop.designer.cs",
			"billing/Billing.dbml",
			"billing/Billing.designer.cs",
		])
		const fileSelection = toInspectableFiles({
			treeEntries,
			modulePaths: ["shop"],
			memberPaths: [],
			inspectionKind: "security",
		})
		expect(fileSelection.designerFiles.map((designerFile) => designerFile.path)).toEqual(["shop/Shop.designer.cs"])
	})
})

describe("folders that are namespaces", () => {
	const namespacePaths = [
		"src/Catalog/Design/ColorTable.cs",
		"src/Insurance/Coverage/PolicyRules.cs",
		"src/Orders/Vendor/Contract.cs",
		"src/Projects/Build/Plan.cs",
		"src/Shop/Views/Vendor/Index.cshtml",
	]

	test("reads a namespace that is named like a category in the ordinary order", () => {
		const treeEntries = toTestTreeEntries(namespacePaths)
		for (const inspectionKind of SOURCE_KINDS) {
			expect(toSelectedPaths(inspectionKind, treeEntries)).toEqual(namespacePaths)
		}
		expect(namespacePaths.filter(isInspectionSupportPath)).toEqual([])
		expect(namespacePaths.map(inspectionPathExclusion)).toEqual(namespacePaths.map(() => undefined))

		// rank a namespace with production code, ahead of a test
		const orderedPaths = [...namespacePaths, "tests/Clinic.Tests/VisitTests.cs"]
		const { files: selectedFiles } = selectInspectionFiles(toTestTreeEntries(orderedPaths.toReversed()), 1_000)
		expect(selectedFiles.map((selectedFile) => selectedFile.path)).toEqual(orderedPaths)
	})

	test("reads the files that decide a project's packages before any source", () => {
		const buildPaths = ["Directory.Packages.props", "build/Common.targets", "nuget.config", "src/Api/Api.csproj"]
		const { files: selectedFiles } = selectInspectionFiles(toTestTreeEntries(["Program.cs", ...buildPaths]), 1_000)
		expect(selectedFiles.map((selectedFile) => selectedFile.path)).toEqual([...buildPaths, "Program.cs"])
	})

	test("applies the folder rules to generated code, fixtures, samples, benchmarks, lower case and other languages", () => {
		const excludedPaths = [
			"src/Api/Generated/Client.cs",
			"tests/Api/Fixtures/Broken.cs",
			"Samples/Basic/Program.cs",
			"src/Clinic.Samples/Program.cs",
			"Benchmarks/Core/Bookings.cs",
			"src/Clinic.Benchmarks.Core/Bookings.cs",
			"build/Tasks.cs",
			"samples/clinic/Visits.cs",
			"src/Coverage/report.ts",
		]
		expectSelectedPaths([...excludedPaths, "src/Api/Visits.cs"], ["src/Api/Visits.cs"])
	})

	test("reads the settings that projects import from a build folder", () => {
		const filePaths = ["build/Common.props", "build/Packages.targets", "eng/Versions.props"]
		expectSelectedPaths([...filePaths, "build/publish.ts"], filePaths)
	})
})
