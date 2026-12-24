// hostile text tests: the readers of files, package lists and release notes take linear time for the longest text that
// a repository or a registry can make slow
import { expect, test } from "bun:test"
import { expandPerformanceReadPaths } from "./inspectionReadDependencies"
import { readInspectionRulebook } from "./inspectionRulebook"
import { inspectionSubjectPaths } from "./inspectionScopes"
import { hasSubjectOperation } from "./inspectionSubjectPatterns"
import { toMavenFlavor } from "./mavenVersions"
import { readPackageLockfiles } from "./packageLockfiles"
import { listReleaseNoteClauses } from "./packageReleaseNotes"
import { satisfiesCargoRequirement } from "./packageVersions"
import { readPythonDependencies } from "./pythonDependencies"
import { detectRepositoryModules } from "./repositoryModules"
import { readTestSource, runTestQualityChecks } from "./sourceReadTestFixtures"
import { REPORT, verifyPerformanceReport } from "./verifyInspectionFindingTestFixtures"

// the most characters of a selected file, and a run of each kind of space as long as such a file
const MAX_FILE_LENGTH = 200_000
const MANY_SPACES = " ".repeat(MAX_FILE_LENGTH)
const BLANK_LINES = "\n".repeat(MAX_FILE_LENGTH)

const readScreenFiles = (filePath: string, fileText: string): unknown =>
	inspectionSubjectPaths({ subject: "frontendRenderingAndBundle", files: new Map([[filePath, fileText]]) })
const readManifest = (fileName: string, manifestText: string): unknown =>
	detectRepositoryModules({ treeEntries: [], manifestTexts: new Map([[fileName, manifestText]]) })
const readPythonFile = (filePath: string, fileText: string): unknown =>
	readPythonDependencies(new Map([[filePath, fileText]]), [], [])
const readReleaseNote = (releaseNoteText: string): unknown =>
	listReleaseNoteClauses(
		{ version: "1.0.0", url: "https://example.com/releases/1.0.0", text: releaseNoteText },
		{ ecosystem: "npm", packageName: "example" },
	)

// each reader with the text that is slow for it if a pattern reads a long run again from each of its characters
const hostileReads: [string, () => unknown][] = [
	["the blank lines of a PHP file", () => readScreenFiles("app/orders.php", BLANK_LINES)],
	["the blank lines of a TypeScript file", () => readScreenFiles("src/orders.ts", BLANK_LINES)],
	["the blank lines of a go.work", () => readManifest("go.work", BLANK_LINES)],
	[
		"the open blocks of a go.work",
		() =>
			expect(() => readManifest("go.work", "use (\n".repeat(MAX_FILE_LENGTH / 6))).toThrow("Workspace patterns exceed"),
	],
	["the blank lines of a Cargo.toml", () => readManifest("Cargo.toml", `[workspace]\n${BLANK_LINES}`)],
	["a list item of a pnpm workspace", () => readManifest("pnpm-workspace.yaml", `packages:\n- ${MANY_SPACES}\u2028.`)],
	["the blank lines of a requirements file", () => readPythonFile("requirements.txt", BLANK_LINES)],
	["the spaces of a requirement", () => readPythonFile("requirements.txt", `flask${MANY_SPACES}==1.0`)],
	[
		"the Python range of a project",
		() =>
			readPythonFile(
				"pyproject.toml",
				`[project]\nname = "app"\nrequires-python = ">=${MANY_SPACES}x"\ndependencies = ["flask==1.0.0"]`,
			),
	],
	[
		"the build part of a crate's version",
		() => satisfiesCargoRequirement(`1.0.0${"+".repeat(MAX_FILE_LENGTH)}\n.`, "1.0"),
	],
	["the qualifier of an artifact's version", () => toMavenFlavor(`1.0-${"x-".repeat(MAX_FILE_LENGTH / 2)}\n.`)],
	["the blank lines of a yarn.lock", () => readPackageLockfiles(new Map([["yarn.lock", `kit@1:${BLANK_LINES}`]]))],
	["the headings of a guide", () => readInspectionRulebook(new Map([["AGENTS.md", `# ${MANY_SPACES}\u2028.`]]))],
	[
		"the links of a guide",
		() => readInspectionRulebook(new Map([["AGENTS.md", "[a](b.md#".repeat(MAX_FILE_LENGTH / 9)]])),
	],
	["the spaces of a model call", () => hasSubjectOperation("aiCalls", "src/ask.ts", `generateText${MANY_SPACES}.`)],
	["the spaces of a release note", () => readReleaseNote(`Adds a client${MANY_SPACES}.`)],
	["the open links of a release note", () => readReleaseNote("[".repeat(MAX_FILE_LENGTH))],
]
test.each(hostileReads)("%s take linear time", (_, readHostileText) => {
	const startedAt = performance.now()
	readHostileText()
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test("a rule line of spaces takes linear time", async () => {
	const snapshotFiles = new Map([
		["AGENTS.md", `${MANY_SPACES}.`],
		["src/orders.ts", 'import { price } from "./prices"\nexport const total = price'],
		["src/prices.ts", "export const price = 1"],
	])
	const sourceRead = readTestSource(snapshotFiles, "quality")

	// start the clock after the rules are read
	const startedAt = performance.now()
	await runTestQualityChecks(snapshotFiles, sourceRead)
	expect(performance.now() - startedAt).toBeLessThan(1000)
})

test("an import line of a worker file takes linear time", () => {
	const snapshotFiles = new Map([
		["src/queue.ts", 'export function start(run) { return queue.add("orders", run) }'],
		["src/worker.ts", `import ${MANY_SPACES}.\nexport function work(run) { return new Worker("orders", run) }`],
	])
	const sourceRead = readTestSource(snapshotFiles)

	// expect the excerpt of the worker file to keep its import of the queue library
	const startedAt = performance.now()
	expandPerformanceReadPaths(snapshotFiles, sourceRead, undefined, {
		paths: ["src/worker.ts"],
		removed: [],
		remainingBytes: 1_000_000,
	})
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test("a cited line as long as its file takes linear time", () => {
	const snapshotFiles = new Map([["src/worker.ts", "#[As".repeat(MAX_FILE_LENGTH / 4)]])
	const startedAt = performance.now()
	verifyPerformanceReport(
		{ ...REPORT, filePath: "src/worker.ts", subject: "capacityAndDeploys", findingType: "deployInterruptsLongWork" },
		snapshotFiles,
	)
	expect(performance.now() - startedAt).toBeLessThan(500)
})
