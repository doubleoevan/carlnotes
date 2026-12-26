// the tests' shared reads. the real source reader runs on files in memory with no reader child. a test that needs
// an exact map writes the source reader's result by hand
import { expect } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { extname, join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import {
	SOURCE_READER_RULES_VERSION,
	type SourceReaderFile,
	type SourceReaderResult,
	sourceReaderResult,
} from "@carlnotes/contracts/sourceReader"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { incrementalClonePaths } from "./incrementalClonePaths"
import { toInspectableFiles } from "./inspectableFiles"
import { createCloneFinder, type InspectionClones, toCloneSearchOrder } from "./inspectionClonePairs"
import type { SnapshotEvidence } from "./inspectionGuidanceEvidence"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandPerformanceReadPaths } from "./inspectionReadDependencies"
import { INSPECTION_READ_RULES, type InspectionReadEvidence } from "./inspectionReadHistory"
import {
	type InspectionRepositoryMap,
	type StoredInspectionMap,
	type StoredInspectionMapFile,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { inspectionPolicyKey, inspectionSubjectPaths } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import { type InspectionSourceRead, joinSourceReads } from "./inspectionSourceRead"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { readDependencies } from "./packageDependencies"
import { collectPerformanceCandidates } from "./performanceCandidates"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { runQualityStaticChecks, toQualityStaticChecksInput } from "./qualityStaticChecks"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { isRubyPath } from "./rubyFilePaths"
import { runSecurityStaticChecks } from "./securityStaticChecks"
import { toSnapshotFrame } from "./snapshotStream"
import {
	READER_MEMORY_LIMIT_BYTES,
	toRequestLine,
	toSourceReaderPath,
	toSourceReaderRequest,
	toSourceReaderResult,
	toStreamFiles,
} from "./sourceReader"

/**
 * Runs the built binary on the files and returns its result.
 */
export function runSourceReader(files: Map<string, string>, inspectionKind: InspectionKind): SourceReaderResult {
	// the request line and then the files' frames. the reader child's standard input has the same bytes
	const readerRequest = toSourceReaderRequest({
		inspectionKind,
		paths: [...files.keys()],
		timeLimitMs: 30_000,
		memoryLimitBytes: READER_MEMORY_LIMIT_BYTES,
	})
	const snapshotFrames = [...toStreamFiles(files, files)].map(([filePath, fileText]) =>
		toSnapshotFrame(filePath, fileText),
	)

	// run the binary to its end
	const { exitCode, stdout, stderr } = Bun.spawnSync([toSourceReaderPath()], {
		stdin: Buffer.concat([toRequestLine(readerRequest), ...snapshotFrames]),
		env: {},
	})
	return toSourceReaderResult({ exitCode: exitCode ?? -1, errorText: stderr.toString() }, stdout.toString())
}

/**
 * Returns the read of the files in the form that the read plan holds.
 */
export function readTestSource(
	files: Map<string, string>,
	inspectionKind: InspectionKind = "performance",
): InspectionSourceRead {
	const readerResult = runSourceReader(files, inspectionKind)
	const unreadPaths = readerResult.unreadPaths.map((unreadPath) => unreadPath.path)
	return joinSourceReads([readerResult], unreadPaths)
}

/**
 * Returns the repository map of the files.
 */
export function readTestMap(files: Map<string, string>): InspectionRepositoryMap {
	return readTestSource(files).map
}

type TestSourceReaderFileFields = Partial<
	Pick<SourceReaderFile, "symbols" | "references" | "unresolved" | "calls" | "bytes" | "lines">
>

// the language that the source reader names for the extensions of the entries that tests write by hand
const TEST_LANGUAGE_BY_EXTENSION: Record<string, string> = {
	".java": "java",
	".kt": "kotlin",
	".kts": "kotlin",
	".ts": "typescript",
}

/**
 * Returns the hash of a file that a test writes by hand. Another revision is the hash of the file after a change.
 */
export function toTestFileHash(filePath: string, fileRevision = 1): string {
	return new Bun.CryptoHasher("sha256").update(`${filePath}#${fileRevision}`).digest("hex")
}

/**
 * Returns a file's map entry, which has no symbols, imports or calls unless the fields name them.
 */
export function toTestSourceReaderFile(filePath: string, mapFields: TestSourceReaderFileFields = {}): SourceReaderFile {
	const emptyEdges = { symbols: [], references: [], unresolved: [], calls: [], routes: [], jobs: [], queries: [] }
	const fileExtension = extname(filePath)
	const language = TEST_LANGUAGE_BY_EXTENSION[fileExtension] ?? fileExtension.slice(1)
	return {
		path: filePath,
		hash: toTestFileHash(filePath),
		bytes: 400,
		lines: 40,
		language,
		...emptyEdges,
		...mapFields,
	}
}

/**
 * Returns the symbols of a class and its methods as the source reader returns them for Java and Kotlin.
 */
export function toTestClassSymbols(
	className: string,
	methodNames: string[] = [],
	// the source reader exports every declaration that is not private
	isExported = true,
): SourceReaderFile["symbols"] {
	const methodSymbols = methodNames.map((methodName, methodIndex) => ({
		name: methodName,
		kind: "method" as const,
		container: className,
		line: 5 + methodIndex * 4,
		endLine: 7 + methodIndex * 4,
		exported: isExported,
	}))
	return [{ name: className, kind: "class", line: 3, endLine: 38, exported: isExported }, ...methodSymbols]
}

/**
 * Returns the read that the pipeline joins from a source reader result written by hand.
 */
export function toTestSourceRead(
	readerResult: Pick<SourceReaderResult, "files"> &
		Partial<Pick<SourceReaderResult, "candidates" | "packageManifests">>,
): InspectionSourceRead {
	// check the result against the source reader's contract
	const checkedResult = sourceReaderResult.parse({
		version: 1,
		rulesVersion: SOURCE_READER_RULES_VERSION,
		candidates: [],
		packageCallSites: [],
		incompletePackages: [],
		packageManifests: [],
		unreadPaths: [],
		peakResidentBytes: 0,
		...readerResult,
	})
	return joinSourceReads([checkedResult], [])
}

// the fields that a stored read shares with the read that plans against it
export const TEST_READ_FIELDS = { selection: "all", rules: "1", alias: "one", lastFullAt: "2026-01-01T00:00:00Z" }

// an Inspection pinned as an incremental read at a commit
export const TEST_PINNED_READ = {
	inspectionId: "inspection-1",
	topicId: "topic-1",
	commitSha: "b".repeat(40),
	readAlias: "inspection-findings",
	readMode: "incremental",
} as PinnedInspectionRow

// a read decision's input without its maps: a read of a later commit, 89 days after the last full read
export const TEST_READ_INPUT = {
	...TEST_READ_FIELDS,
	first: false,
	isAncestor: true,
	now: new Date("2026-03-31T00:00:00Z"),
}

type ListSelectedPathsOptions = { previousFiles: Map<string, string>; currentFiles: Map<string, string> }

/**
 * Returns the paths that an incremental read of the current files selects after a complete read of the previous files,
 * in path order.
 */
export function listSelectedPaths({ previousFiles, currentFiles }: ListSelectedPathsOptions): string[] {
	const readDecision = decideInspectionRead({
		...TEST_READ_INPUT,
		previous: { ...TEST_READ_FIELDS, map: toStoredInspectionMap(readTestMap(previousFiles)) },
		current: readTestMap(currentFiles),
	})
	expect(readDecision).toMatchObject({ mode: "incremental", reasons: [] })
	return [...readDecision.paths].sort()
}

/**
 * Returns the paths that an incremental read selects if one source file has a new comment, in path order.
 */
export function listPathsSelectedForChange(snapshotFiles: Map<string, string>, changedPath: string): string[] {
	return listSelectedPaths({ previousFiles: snapshotFiles, currentFiles: addComment(snapshotFiles, changedPath) })
}

/**
 * Returns the paths that a widened Performance read of one changed source file holds, in path order.
 */
export function listPerformancePathsOfChange(snapshotFiles: Map<string, string>, changedPath: string): string[] {
	const readDecision = { paths: [changedPath], removed: [], remainingBytes: 5000 }
	const previousMap = readPreviousTestMap(snapshotFiles, changedPath)
	const expandedPaths = expandPerformanceReadPaths(
		snapshotFiles,
		readTestSource(snapshotFiles),
		previousMap,
		readDecision,
	)
	return expandedPaths?.sort() ?? []
}

/**
 * Returns the map of a last read that saw another text of one source file.
 */
export function readPreviousTestMap(snapshotFiles: Map<string, string>, changedPath: string): StoredInspectionMap {
	return toStoredInspectionMap(readTestMap(addComment(snapshotFiles, changedPath)))
}

// the files with a comment at the end of one source file
function addComment(snapshotFiles: Map<string, string>, changedPath: string): Map<string, string> {
	const commentSign = isRubyPath(changedPath) ? "#" : "//"
	return new Map(snapshotFiles).set(changedPath, `${snapshotFiles.get(changedPath)}${commentSign} changed\n`)
}

/**
 * Returns the files that an inspection kind selects from the tree of the files.
 */
export function selectFilesOfKind(
	snapshotFiles: Map<string, string>,
	inspectionKind: InspectionKind,
): Map<string, string> {
	const treeEntries = [...snapshotFiles].map(([filePath, fileText]) => ({ path: filePath, size: fileText.length }))
	const { files: selectedFiles } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind })
	const selectedPaths = new Set(selectedFiles.map((selectedFile) => selectedFile.path))
	return new Map([...snapshotFiles].filter(([filePath]) => selectedPaths.has(filePath)))
}

/**
 * Returns a file of the map that a read's evidence stores.
 */
export function findStoredFile(
	snapshotFiles: Map<string, string>,
	filePath: string,
): StoredInspectionMapFile | undefined {
	return toStoredInspectionMap(readTestMap(snapshotFiles)).files.find((mapFile) => mapFile.path === filePath)
}

/**
 * Returns the files that a subject reads of a selection with no static check candidate, in path order.
 */
export function listSubjectPaths(inspectionSubject: InspectionSubject, snapshotFiles: Map<string, string>): string[] {
	const subjectPaths = inspectionSubjectPaths({
		subject: inspectionSubject,
		files: snapshotFiles,
		map: readTestMap(snapshotFiles),
		candidates: [],
	})
	return [...subjectPaths].sort()
}

/**
 * Returns a Performance read's evidence on a map at a commit, as the read stores it.
 */
export function toTestReadEvidence(map: StoredInspectionMap, commitSha: string): InspectionReadEvidence {
	return {
		selection: toModulePathsHash(null, "performance"),
		map,
		commitSha,
		alias: "fixture",
		lastFullAt: new Date().toISOString(),
		policyKey: inspectionPolicyKey("performance"),
		rules: `${INSPECTION_READ_RULES}:performance-v2`,
		notes: [],
		architecture: EMPTY_ARCHITECTURE,
		commitCount: null,
	}
}

/**
 * Returns the direct dependencies of the files with the call sites that the binary found.
 */
export function readTestDependencies(files: Map<string, string>): ReturnType<typeof readDependencies> {
	return readDependencies(files, readTestSource(files, "upgrades"))
}

/**
 * Returns the Performance candidates of the files by subject.
 */
export function runTestPerformanceChecks(files: Map<string, string>): ReturnType<typeof collectPerformanceCandidates> {
	const { candidates: sourceCandidates, map: repositoryMap } = readTestSource(files)
	return collectPerformanceCandidates({ sourceCandidates, repositoryMap })
}

/**
 * Returns the Security candidates of the files.
 */
export function runTestSecurityChecks(files: Map<string, string>): ReturnType<typeof runSecurityStaticChecks> {
	return runSecurityStaticChecks({ sourceCandidates: readTestSource(files, "security").candidates }, files)
}

/**
 * Returns the Quality candidates of the files, from the source reader's read or one that a test wrote by hand.
 */
export async function runTestQualityChecks(
	files: Map<string, string>,
	sourceRead: InspectionSourceRead = readTestSource(files, "quality"),
): Promise<InspectionFindingCandidate<"quality">[]> {
	const { request, files: orderedFiles } = toQualityStaticChecksInput(files, sourceRead)
	return (await runQualityStaticChecks(request, orderedFiles)).inspectionFindingCandidates
}

/**
 * Returns the Quality leads of the files with one line for each.
 */
export async function listTestQualityLeads(snapshotFiles: Map<string, string>): Promise<string[]> {
	return (await runTestQualityChecks(snapshotFiles)).map(toLeadText)
}

/**
 * Returns one line for a Quality lead with its check, its place and what the check saw.
 */
export function toLeadText(qualityCandidate: InspectionFindingCandidate<"quality">): string {
	return `${qualityCandidate.checkName} ${qualityCandidate.path}:${qualityCandidate.line} ${qualityCandidate.checkObservation}`
}

/**
 * Returns the copies among the files.
 */
export function findTestClones(files: Map<string, string>): InspectionClones {
	const cloneFinder = createCloneFinder()
	for (const [filePath, fileText] of toCloneSearchOrder(files)) {
		cloneFinder.addFile(filePath, fileText)
	}
	return cloneFinder.finish()
}

/**
 * Returns the changed file and the files that an incremental read adds because they hold a copy of it.
 */
export function listCopiesOf(changedPath: string, snapshotFiles: Map<string, string>): Promise<string[] | null> {
	return incrementalClonePaths({ paths: [changedPath], remainingBytes: 10_000 }, streamFiles(snapshotFiles))
}

// the files one at a time, as the reader child receives them
async function* streamFiles(snapshotFiles: Map<string, string>): AsyncGenerator<[string, string]> {
	yield* snapshotFiles
}

/**
 * Returns the files with their map. Rechecks and guidance read a snapshot in the same form.
 */
export function toTestSnapshotEvidence(files: Map<string, string>): SnapshotEvidence {
	const mapFiles = readTestMap(files).files
	return { snapshotFiles: files, mapFilesByPath: new Map(mapFiles.map((mapFile) => [mapFile.path, mapFile])) }
}

/**
 * Writes the fixture binary into the folder and returns the binary's path. A file's name tells the binary how to fail.
 */
export function writeFixtureBinary(folderPath: string): string {
	// write an executable script. the reader child starts the binary with an empty environment
	const binaryPath = join(folderPath, "source-reader.ts")
	const fixtureUrl = new URL("./sourceReaderFixture.ts", import.meta.url)
	writeFileSync(binaryPath, `#!${process.execPath}\nimport ${JSON.stringify(Bun.fileURLToPath(fixtureUrl))}\n`)
	chmodSync(binaryPath, 0o755)
	return binaryPath
}

// the folders that a test made and the settings that a test may change. the folders are removed once the test ends
const temporaryFolders: string[] = []
const restoreSettings = saveEnvSettings(["SOURCE_READER_PATH", "TMPDIR"])

/**
 * Restores the reader settings that a test changed and removes the folders that the test made.
 */
export function restoreReaderTestSettings(): void {
	restoreSettings()
	for (const folderPath of temporaryFolders.splice(0)) {
		rmSync(folderPath, { recursive: true, force: true })
	}
}

/**
 * Makes a temporary folder that the next restore removes.
 */
export function makeTemporaryFolder(): string {
	const folderPath = mkdtempSync(join(tmpdir(), "reader-test-"))
	temporaryFolders.push(folderPath)
	return folderPath
}

/**
 * Runs the reads of one test on the fixture binary. The fixture binary fails by file name.
 */
export function useFixtureBinary(): void {
	Bun.env.SOURCE_READER_PATH = writeFixtureBinary(makeTemporaryFolder())
}

/**
 * Runs the reads of one test on a binary path that holds no file, inside a new folder that only this user can write.
 */
export function useMissingReaderBinary(): void {
	Bun.env.SOURCE_READER_PATH = join(makeTemporaryFolder(), "source-reader")
}
