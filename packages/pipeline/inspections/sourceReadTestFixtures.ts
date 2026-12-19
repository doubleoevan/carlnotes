// the tests' shared reads. the real source reader runs on files in memory with no reader child
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { SourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { createCloneFinder, type InspectionClones, toCloneSearchOrder } from "./inspectionClonePairs"
import type { SnapshotEvidence } from "./inspectionGuidanceEvidence"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { type InspectionSourceRead, joinSourceReads } from "./inspectionSourceRead"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { readDependencies } from "./packageDependencies"
import { collectPerformanceCandidates } from "./performanceCandidates"
import { runQualityStaticChecks, toQualityStaticChecksInput } from "./qualityStaticChecks"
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
 * Returns the Quality candidates of the files.
 */
export async function runTestQualityChecks(
	files: Map<string, string>,
): Promise<InspectionFindingCandidate<"quality">[]> {
	const { request, files: orderedFiles } = toQualityStaticChecksInput(files, readTestSource(files, "quality"))
	return (await runQualityStaticChecks(request, orderedFiles)).inspectionFindingCandidates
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
const { SOURCE_READER_PATH, TMPDIR } = Bun.env

/**
 * Restores the reader settings that a test changed and removes the folders that the test made.
 */
export function restoreReaderTestSettings(): void {
	restoreSetting("SOURCE_READER_PATH", SOURCE_READER_PATH)
	restoreSetting("TMPDIR", TMPDIR)
	for (const folderPath of temporaryFolders.splice(0)) {
		rmSync(folderPath, { recursive: true, force: true })
	}
}

function restoreSetting(settingName: string, settingValue: string | undefined): void {
	if (settingValue === undefined) {
		delete Bun.env[settingName]
	} else {
		Bun.env[settingName] = settingValue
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
