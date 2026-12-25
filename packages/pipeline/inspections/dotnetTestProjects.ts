// find the .NET projects that no name shows to be tests, by the test packages and settings in their project files
import { posix } from "node:path"
import { isDotnetPath } from "@carlnotes/contracts/inspectionPackageChanges"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { findDotnetProjectPath, isDotnetProject } from "./dotnetManifestPaths"
import { isDotnetTest, sharedExclusion } from "./inspectionFileRules"
import type { RepositoryTreeEntry } from "./repositoryReader"

// the limits on the project files that one selection reads. a project past a limit counts as production code
const MAXIMUM_PROJECT_FILES = 64
const MAXIMUM_PROJECT_BYTES = 512 * 1024

// a C# file that is named like a test class. only a project with such a file is read
const TEST_CLASS_PATH_PATTERN = /(?:Tests?|Specs?|TestCase|Facts|Fixture)\.cs$/
// the file that starts an app. a project with one is the app itself, even if its tests stand beside its code
const APP_START_PATH_PATTERN = /(?:^|\/)(?:Program|Startup|Global\.asax)\.cs$/i

// what turns a project into a test project: the package or the SDK of a test runner, or the setting itself
const TEST_PACKAGE_NAMES = ["microsoft.net.test.sdk", "mstest", "tunit", "xunit.v3"]
const TEST_PACKAGE_PATTERN = new RegExp(
	`<PackageReference\\s[^>]{0,500}?\\bInclude\\s*=\\s*"(?:${TEST_PACKAGE_NAMES.map(RegExp.escape).join("|")})"|"MSTest\\.Sdk[/"]`,
	"i",
)
const TEST_SETTING_PATTERN = /<IsTestProject>\s*(true|false)\s*</i
// a comment or a CDATA section of XML, which hold no elements. one that nothing closes goes on to the end of the text
const XML_TEXT_PATTERN = /<!(?:--[\s\S]*?(?:-->|$)|\[CDATA\[[\s\S]*?(?:\]\]>|$))/g

/**
 * Marks the files of each .NET project that only its project file shows to be a test. A failed read marks none.
 */
export async function markDotnetTestProjects(
	treeEntries: RepositoryTreeEntry[],
	readFiles: (paths: string[]) => Promise<Map<string, string>>,
): Promise<RepositoryTreeEntry[]> {
	// choose the project files to read, the first ones by path
	const unclearProjectPaths = listUnclearProjects(
		treeEntries.filter((treeEntry) => !sharedExclusion(treeEntry)).map((treeEntry) => treeEntry.path),
	)
	const projectPaths = limitProjectPaths(unclearProjectPaths, treeEntries)
	if (!projectPaths.length) {
		return treeEntries
	}

	// read them, with one more try
	try {
		const projectTexts = await runWithRetries({
			attempts: 2,
			delayMs: 200,
			runAttempt: () => readFiles(projectPaths),
		})
		const testProjectPaths = new Set(
			projectPaths.filter((projectPath) => isTestProjectText(projectTexts.get(projectPath))),
		)
		return markProjectFiles(treeEntries, testProjectPaths)
	} catch (readError) {
		reportError(readError, "inspection", { step: "testProjects" })
		return treeEntries
	}
}

/**
 * Finds the test projects of a snapshot that no name shows. Returns the paths of their .NET files.
 */
export function findDotnetTestFiles(snapshotFiles: ReadonlyMap<string, string>): Set<string> {
	const testProjectPaths = listUnclearProjects([...snapshotFiles.keys()]).filter((projectPath) =>
		isTestProjectText(snapshotFiles.get(projectPath)),
	)
	const projectPaths = new Set(testProjectPaths)
	return new Set(
		projectPaths.size
			? snapshotFiles.keys().filter((filePath) => isFileOfProjects(filePath, snapshotFiles, projectPaths))
			: [],
	)
}

// list the projects that have a test class but neither a test name nor a file that starts an app
function listUnclearProjects(filePaths: string[]): string[] {
	const projectPaths = new Set(filePaths.filter(isDotnetProject))
	if (!projectPaths.size) {
		return []
	}

	// find the projects of the test classes that no folder name shows, and the folders that start an app
	const testClassPaths = filePaths.filter(
		(filePath) => TEST_CLASS_PATH_PATTERN.test(filePath) && !isDotnetTest(filePath),
	)
	const unclearPaths = new Set(
		testClassPaths.flatMap((filePath) => findDotnetProjectPath(filePath, projectPaths) ?? []),
	)
	const appFolders = new Set(
		filePaths.filter((filePath) => APP_START_PATH_PATTERN.test(filePath)).map((filePath) => posix.dirname(filePath)),
	)

	// sort them, because a limited read takes the first ones
	return [...unclearPaths]
		.filter((projectPath) => !isDotnetTest(projectPath) && !appFolders.has(posix.dirname(projectPath)))
		.sort()
}

// keep the project files that fit the limits
function limitProjectPaths(projectPaths: string[], treeEntries: RepositoryTreeEntry[]): string[] {
	const sizesByPath = new Map(treeEntries.map((treeEntry) => [treeEntry.path, treeEntry.size]))
	const limitedPaths: string[] = []
	let remainingBytes = MAXIMUM_PROJECT_BYTES
	for (const projectPath of projectPaths) {
		// pass over a large file and go on with the smaller ones after it
		const projectBytes = sizesByPath.get(projectPath) ?? 0
		if (limitedPaths.length < MAXIMUM_PROJECT_FILES && projectBytes <= remainingBytes) {
			limitedPaths.push(projectPath)
			remainingBytes -= projectBytes
		}
	}
	return limitedPaths
}

/**
 * Checks whether a package makes the project that uses it a test project.
 */
export function isTestPackage(packageName: string): boolean {
	return TEST_PACKAGE_NAMES.includes(packageName.toLowerCase())
}

/**
 * Checks whether the SDK of a project makes it a test project. The name can end with a version.
 */
export function isTestSdk(sdkName: string): boolean {
	return /^mstest\.sdk(?:\/|$)/i.test(sdkName)
}

// the setting decides if a project file has it, and a test package decides otherwise
function isTestProjectText(projectText = ""): boolean {
	const activeText = projectText.replaceAll(XML_TEXT_PATTERN, "")
	const testSetting = TEST_SETTING_PATTERN.exec(activeText)?.[1]?.toLowerCase()
	return testSetting ? testSetting === "true" : TEST_PACKAGE_PATTERN.test(activeText)
}

function markProjectFiles(
	treeEntries: RepositoryTreeEntry[],
	testProjectPaths: ReadonlySet<string>,
): RepositoryTreeEntry[] {
	if (!testProjectPaths.size) {
		return treeEntries
	}
	// a file belongs to the nearest project, so a project inside a test project keeps its own files
	const projectPaths = new Set(treeEntries.map((treeEntry) => treeEntry.path).filter(isDotnetProject))
	return treeEntries.map((treeEntry) =>
		isFileOfProjects(treeEntry.path, projectPaths, testProjectPaths)
			? { ...treeEntry, isTestProject: true }
			: treeEntry,
	)
}

function isFileOfProjects(
	filePath: string,
	repositoryPaths: ReadonlySet<string> | ReadonlyMap<string, string>,
	projectPaths: ReadonlySet<string>,
): boolean {
	return isDotnetPath(filePath) && projectPaths.has(findDotnetProjectPath(filePath, repositoryPaths) ?? "")
}
