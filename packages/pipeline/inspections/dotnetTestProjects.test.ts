// the tests for the test projects of .NET: the ones that their name shows, the ones that only their project file shows,
// and what each kind reads of them
import { afterAll, describe, expect, spyOn, test } from "bun:test"
import * as monitoring from "@carlnotes/server/monitoring"
import { isInspectionSupportPath } from "./inspectionFilePriority"
import { isDotnetTest } from "./inspectionFileRules"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { measureRepository } from "./measureRepository"
import { readInspectionTree } from "./readInspectionTree"
import type { RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"
import { SOURCE_KINDS, toSelectedPaths, toTestTreeEntries } from "./repositoryTreeTestFixtures"

// a failed read of project files is reported. keep the reports off the test output and count them
const reportSpy = spyOn(monitoring, "reportError").mockImplementation(() => undefined)
afterAll(() => reportSpy.mockRestore())

// a project file with a test runner's package, and one with an ordinary package
const TEST_PROJECT_TEXT =
	'<Project Sdk="Microsoft.NET.Sdk"><PackageReference Include="Microsoft.NET.Test.Sdk" /></Project>'
const APP_PROJECT_TEXT =
	'<Project Sdk="Microsoft.NET.Sdk"><PackageReference Include="Dapper" Version="2.1.66" /></Project>'

// return a reader of a repository whose project files have a text, and the paths that it was asked for
function toProjectReader(
	treeEntries: RepositoryTreeEntry[],
	projectTexts: Map<string, string>,
): { reader: RepositoryReader; requestedPaths: string[] } {
	const requestedPaths: string[] = []
	const readFiles = async (
		_repository: unknown,
		_commitSha: string,
		filePaths: string[],
	): Promise<Map<string, string>> => {
		requestedPaths.push(...filePaths)
		return new Map([...projectTexts].filter(([projectPath]) => filePaths.includes(projectPath)))
	}
	return { reader: { listTree: async () => treeEntries, readFiles } as unknown as RepositoryReader, requestedPaths }
}

// read a tree as the preview and the pin do
function readTestTree(repositoryReader: RepositoryReader): Promise<RepositoryTreeEntry[]> {
	return readInspectionTree(repositoryReader, { githubOwner: "acme", githubName: "clinic" }, "abc")
}

describe(".NET tests", () => {
	const testPaths = [
		"tests/Clinic.Api.Tests/VisitTests.cs",
		"src/ClinicSpecs/Booking.cs",
		"src/Clinic.UITests/Login.razor",
		"Test/Helpers.cs",
	]
	const productionPaths = [
		"src/Contest/Entry.cs",
		"src/Latest/News.cs",
		"src/Clinic.Testing.Tools/Clock.cs",
		"src/Api/Specs/VisitSpec.cs",
	]

	test("leaves test projects out for Performance and Tech Stack and keeps them for Quality and Security", () => {
		const treeEntries = toTestTreeEntries([...productionPaths, ...testPaths])
		for (const inspectionKind of SOURCE_KINDS) {
			const expectedPaths = inspectionKind === "performance" ? productionPaths : [...productionPaths, ...testPaths]
			expect(toSelectedPaths(inspectionKind, treeEntries)).toEqual(expectedPaths)
		}

		// leave test source out of Tech Stack, and name each test path as test and support code
		expect(toSelectedPaths("upgrades", treeEntries)).toEqual(productionPaths)
		expect(testPaths.filter((testPath) => !isDotnetTest(testPath) || !isInspectionSupportPath(testPath))).toEqual([])
		expect(productionPaths.filter(isDotnetTest)).toEqual([])
	})

	test("applies the names to .NET files alone", () => {
		expect(["src/clientTests/app.ts", "src/VisitTests/Visit.java"].filter(isDotnetTest)).toEqual([])
	})

	test("keeps the project file of a test project for Tech Stack", () => {
		const filePaths = ["src/Api/Api.csproj", "src/Api/Visits.cs", "tests/Api.Tests/Api.Tests.csproj"]
		expect(toSelectedPaths("upgrades", toTestTreeEntries([...filePaths, "tests/Api.Tests/VisitTests.cs"]))).toEqual(
			filePaths,
		)
	})
})

describe("test projects that only their project file shows", () => {
	const projectPath = "src/Clinic.Checks/Clinic.Checks.csproj"
	const checkPaths = [projectPath, "src/Clinic.Checks/BookingTests.cs", "src/Clinic.Checks/Support/Clock.cs"]
	const appPaths = ["src/Clinic/Clinic.csproj", "src/Clinic/Visits.cs"]
	const treeEntries = toTestTreeEntries([...appPaths, ...checkPaths])

	test("applies the test rule to every file of the project in the estimate and in the pinned read", async () => {
		const { reader: repositoryReader, requestedPaths } = toProjectReader(
			treeEntries,
			new Map([[projectPath, TEST_PROJECT_TEXT]]),
		)
		const markedEntries = await readTestTree(repositoryReader)
		expect(requestedPaths).toEqual([projectPath])

		// read the project's files for Quality and Security alone
		expect(toSelectedPaths("performance", markedEntries)).toEqual(appPaths)
		expect(toSelectedPaths("upgrades", markedEntries)).toEqual([...appPaths, projectPath])
		for (const inspectionKind of ["quality", "security"] as const) {
			expect(toSelectedPaths(inspectionKind, markedEntries)).toEqual([...appPaths, ...checkPaths])
		}

		// the estimate measures the same files
		const testRepository = { githubOwner: "acme", githubName: "clinic" }
		const repositoryMeasure = await measureRepository({
			reader: repositoryReader,
			repository: testRepository,
			commitSha: "abc",
			modulePaths: null,
			inspectionKind: "performance",
		})
		expect(repositoryMeasure.inspectableBytes).toBe(appPaths.length * 10)
		expect(repositoryMeasure.skipCounts).toEqual({ tests: checkPaths.length })
	})

	test.each([
		["a setting that says so", "<IsTestProject>true</IsTestProject>", true],
		["the SDK of a test runner", '<Project Sdk="MSTest.Sdk/3.6.4" />', true],
		["a test package", "<PackageReference\n  Version='3.0'\n  Include = \"xunit.v3\" />", true],
		["a setting that denies it", `${TEST_PROJECT_TEXT}<IsTestProject>false</IsTestProject>`, false],
		["a setting in a comment", "<!-- <IsTestProject>true</IsTestProject> -->", false],
		["a test package in a comment that never ends", `<!-- ${TEST_PROJECT_TEXT}`, false],
		["a text that starts no comment", `<Note><![CDATA[<!-- ]]></Note>${TEST_PROJECT_TEXT}`, true],
		["a library for tests alone", '<PackageReference Include="xunit.extensibility.core" />', false],
		["an ordinary package", APP_PROJECT_TEXT, false],
	])("tells by its project file whether a project holds tests: %s", async (_name, projectText, isTestProject) => {
		const { reader: repositoryReader } = toProjectReader(treeEntries, new Map([[projectPath, projectText]]))
		const markedEntries = await readTestTree(repositoryReader)
		expect(markedEntries.filter((treeEntry) => treeEntry.isTestProject).map((markedEntry) => markedEntry.path)).toEqual(
			isTestProject ? checkPaths : [],
		)
	})

	test("reads no project file if the name, the files or the start file of the project settle the question", async () => {
		const decidedEntries = toTestTreeEntries([
			...appPaths,
			"tests/Api.Tests/Api.Tests.csproj",
			"tests/Api.Tests/VisitTests.cs",
			"src/Web/Web.csproj",
			"src/Web/Program.cs",
			"src/Web/VisitTests.cs",
			"samples/Demo/Demo.csproj",
			"samples/Demo/DemoTests.cs",
		])
		const { reader: repositoryReader, requestedPaths } = toProjectReader(decidedEntries, new Map())
		expect(await readTestTree(repositoryReader)).toEqual(decidedEntries)
		expect(requestedPaths).toEqual([])
	})

	test("keeps the files of a project inside a test project", async () => {
		const nestedEntries = toTestTreeEntries([
			...checkPaths,
			"src/Clinic.Checks/App/App.csproj",
			"src/Clinic.Checks/App/Run.cs",
		])
		const { reader: repositoryReader } = toProjectReader(nestedEntries, new Map([[projectPath, TEST_PROJECT_TEXT]]))
		expect(toSelectedPaths("performance", await readTestTree(repositoryReader))).toEqual([
			"src/Clinic.Checks/App/App.csproj",
			"src/Clinic.Checks/App/Run.cs",
		])
	})

	test("reads at most 64 project files and counts the others as production code", async () => {
		const projectPaths = Array.from(
			{ length: 65 },
			(_, projectIndex) => `src/Checks${String(projectIndex).padStart(2, "0")}/Checks.csproj`,
		)
		const manyEntries = toTestTreeEntries(
			projectPaths.flatMap((projectPath) => [projectPath, projectPath.replace("Checks.csproj", "VisitTests.cs")]),
		)
		const { reader: repositoryReader, requestedPaths } = toProjectReader(
			manyEntries,
			new Map(projectPaths.map((projectPath) => [projectPath, TEST_PROJECT_TEXT])),
		)
		const selectedPaths = toSelectedPaths("performance", await readTestTree(repositoryReader))
		expect(requestedPaths).toEqual(projectPaths.slice(0, 64))
		expect(selectedPaths).toEqual(["src/Checks64/Checks.csproj", "src/Checks64/VisitTests.cs"])
	})

	test("passes over a project file that is larger than all of them may be together", async () => {
		const largeEntry = { path: "src/A.Checks/A.csproj", size: 600_000 }
		const { reader: repositoryReader, requestedPaths } = toProjectReader(
			[largeEntry, ...toTestTreeEntries(["src/A.Checks/VisitTests.cs"]), ...treeEntries],
			new Map([[projectPath, TEST_PROJECT_TEXT]]),
		)
		await readTestTree(repositoryReader)
		expect(requestedPaths).toEqual([projectPath])
	})

	test("goes on without the marks after a failed read, and reports it once", async () => {
		reportSpy.mockClear()
		let attemptCount = 0
		const repositoryReader = {
			listTree: async () => treeEntries,
			readFiles: async () => {
				attemptCount++
				throw new Error("GitHub is down")
			},
		} as unknown as RepositoryReader
		expect(await readTestTree(repositoryReader)).toEqual(treeEntries)
		expect([attemptCount, reportSpy.mock.calls.length]).toEqual([2, 1])
	})

	test("keeps the project out of the Security subjects that read no tests", () => {
		const snapshotFiles = new Map([
			["src/Clinic/Clinic.csproj", APP_PROJECT_TEXT],
			["src/Clinic/Visits.cs", "class Visits { }"],
			[projectPath, TEST_PROJECT_TEXT],
			["src/Clinic.Checks/BookingTests.cs", "class BookingTests { }"],
			["src/Clinic.Checks/Support/Clock.cs", "class Clock { }"],
		])
		const listPaths = (securitySubject: "inputHandling" | "secrets"): string[] =>
			[...inspectionSubjectPaths({ subject: securitySubject, files: snapshotFiles })].filter((filePath) =>
				filePath.endsWith(".cs"),
			)
		expect(listPaths("inputHandling")).toEqual(["src/Clinic/Visits.cs"])
		expect(listPaths("secrets")).toHaveLength(3)
	})
})
