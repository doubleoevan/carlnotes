// the tests for the project that Tech Stack needs beside C# source, and the build files above and beside it that decide its
// packages
import { describe, expect, test } from "bun:test"
import { toInspectableFiles } from "./inspectableFiles"
import { findPackageManifestPath, findRootManifestPaths } from "./packageManifestPaths"
import { hasSupportedWorkspace, selectPackageMetadata } from "./pinnedPackageChangeRead"
import { measureTestTree, SOURCE_KINDS, toSelectedPaths, toTestTreeEntries } from "./repositoryTreeTestFixtures"

describe(".NET projects in Tech Stack", () => {
	// the files that the project of a picked folder inherits, that project, and another project with its own files
	const inheritedPaths = [
		"Directory.Build.props",
		"Directory.Build.targets",
		"Directory.Packages.props",
		"build/Common.props",
		"global.json",
		"nuget.config",
	]
	const projectPaths = ["src/Api/Api.csproj", "src/Api/packages.lock.json", "src/Api/Visits.cs"]
	const otherPaths = ["src/Billing/Billing.csproj", "src/Billing/Bill.cs", "src/Billing/packages.lock.json"]
	const filePaths = [...inheritedPaths, ...projectPaths, ...otherPaths]

	test("offers a .NET project at the estimate and at the pin", async () => {
		expect(await measureTestTree("upgrades", filePaths)).toMatchObject({
			supportsPackageChanges: true,
			unsupportedWorkspaces: [],
		})
		const treeEntries = toTestTreeEntries(filePaths)
		const rootManifestPaths = findRootManifestPaths(filePaths, treeEntries)
		expect(hasSupportedWorkspace(filePaths, rootManifestPaths, treeEntries)).toBe(true)
	})

	test("keeps the files above a picked project that decide its packages", async () => {
		const treeEntries = toTestTreeEntries(filePaths)
		const listPaths = (modulePaths: string[], memberPaths: string[]): string[] =>
			toInspectableFiles({ treeEntries, inspectionKind: "upgrades", modulePaths, memberPaths }).files.map(
				(selectedFile) => selectedFile.path,
			)
		// a workspace member of a repository that has an npm workspace too, and then a picked folder of an ordinary
		// repository
		expect(listPaths(["src/Api"], ["src/Api", "web"])).toEqual([...inheritedPaths, ...projectPaths])
		expect(listPaths(["src"], [])).toEqual(filePaths)
		expect(await measureTestTree("upgrades", filePaths, ["src"])).toMatchObject({ supportsPackageChanges: true })

		// the pinned read finds the same files outside a snapshot that holds the picked project alone
		expect(findRootManifestPaths(projectPaths, treeEntries).sort()).toEqual(
			[...inheritedPaths, "src/Api/Api.csproj", "src/Api/packages.lock.json"].sort(),
		)
	})

	test("keeps the project file above a picked folder of code", () => {
		const treeEntries = toTestTreeEntries(["Clinic.csproj", "Visits/Visit.cs", "Billing/Bill.cs"])
		const fileSelection = toInspectableFiles({
			treeEntries,
			inspectionKind: "upgrades",
			modulePaths: ["Visits"],
			memberPaths: [],
		})
		expect(fileSelection.files.map((selectedFile) => selectedFile.path)).toEqual(["Clinic.csproj", "Visits/Visit.cs"])
	})

	test("names no root script beside a root project as an unsupported workspace", async () => {
		const rootPaths = ["Clinic.csproj", "gulpfile.js", "Visits/Visit.cs"]
		expect(await measureTestTree("upgrades", rootPaths)).toMatchObject({
			supportsPackageChanges: true,
			unsupportedWorkspaces: [],
		})
	})

	test("refuses C# source that no project file governs", async () => {
		// a solution, the central versions, a lock and the project of a sibling qualify no workspace
		for (const otherFilePaths of [
			[],
			["Clinic.sln", "Directory.Packages.props", "app/packages.lock.json"],
			["billing/Billing.csproj"],
		]) {
			expect(await measureTestTree("upgrades", [...otherFilePaths, "app/Visits.cs"])).toMatchObject({
				supportsPackageChanges: false,
				unsupportedWorkspaces: ["app"],
			})
		}
		// a project with no source and an oversized project file qualify none either
		expect(await measureTestTree("upgrades", ["app/App.csproj"])).toMatchObject({ supportsPackageChanges: false })
		const oversizedProject = { path: "app/App.csproj", size: 300_000 }
		expect(findRootManifestPaths(["app/Visits.cs"], [oversizedProject])).toEqual([])
	})

	test("takes the nearest project above a C# file, the first by name in one folder", () => {
		const manifestPaths = new Set(["src/B.csproj", "src/A.csproj", "src/Api/Api.csproj", "src/Api/package.json"])
		expect(findPackageManifestPath("src/Api/Visits/Visit.cs", manifestPaths)).toBe("src/Api/Api.csproj")
		expect(findPackageManifestPath("src/Shared/Clock.cs", manifestPaths)).toBe("src/A.csproj")
		expect(findPackageManifestPath("tools/Run.cs", manifestPaths)).toBeUndefined()
		expect(findPackageManifestPath("src/Api/Index.cshtml", manifestPaths)).toBeUndefined()
	})

	test("reads the lock as metadata beside a selected project alone", () => {
		for (const inspectionKind of SOURCE_KINDS) {
			expect(toSelectedPaths(inspectionKind, toTestTreeEntries(filePaths))).not.toContain("src/Api/packages.lock.json")
		}

		// a large lock beside a selected project is read, and one beside no selected project stays out
		const snapshotFiles = new Map(["src/Api/Api.csproj", "src/Api/Visits.cs"].map((filePath) => [filePath, ""]))
		const lockEntries = [
			{ path: "src/Api/packages.lock.json", size: 1_500_000 },
			{ path: "src/Billing/packages.lock.json", size: 10 },
		]
		expect(selectPackageMetadata(lockEntries, snapshotFiles, [])).toEqual({
			paths: ["src/Api/packages.lock.json"],
			packageMetadataGaps: [],
		})
		const oversizedLock = { path: "src/Api/packages.lock.json", size: 2_000_000 }
		expect(selectPackageMetadata([oversizedLock], snapshotFiles, []).packageMetadataGaps).toEqual([
			{ filePath: "src/Api/packages.lock.json", packageCoverageReason: "The file exceeds the metadata size limit." },
		])
	})
})
