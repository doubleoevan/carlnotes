// prepare one commit in a memory-limited child and keep repository text in memory without running or importing it
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { isGuideCandidate, toInspectableFiles } from "./inspectableFiles"
import { type ArchiveReadLimits, ArchiveTooLargeError, INSPECTION_ARCHIVE_LIMITS } from "./inspectionArchive"
import { readInspectionRulebook } from "./inspectionRulebook"
import { findWorkspaceMemberPaths, REPOSITORY_MODULE_MANIFEST_PATHS } from "./repositoryModules"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"
import { redactSecretValues } from "./secretValues"

// identify configuration files that may supply excerpts to prompts and films
const PERFORMANCE_CONFIG_PATH =
	/(?:\.(?:jsonc?|ya?ml|toml|tf|ini|conf|cfg|properties|xml)|(?:Dockerfile|Procfile|Jenkinsfile)(?:\.[^/]*)?)$/i

/**
 * Redacts configuration secrets before the snapshot supplies excerpts.
 */
export function redactPerformanceConfigSecrets(snapshotFiles: Map<string, string>): void {
	for (const [snapshotFilePath, sourceText] of snapshotFiles) {
		if (PERFORMANCE_CONFIG_PATH.test(snapshotFilePath)) {
			snapshotFiles.set(snapshotFilePath, redactSecretValues(sourceText))
		}
	}
}

// budget resident memory for the selected files and archive buffers
const SNAPSHOT_MEMORY_LIMIT_BYTES = 768 * 1024 * 1024

// leave a minute of the ten-minute activity for work outside the archive read
const SNAPSHOT_TIME_LIMIT_MS = 9 * 60 * 1000

// locate the archive reader beside this module
const CHILD_PROCESS_PATH = Bun.fileURLToPath(new URL("./inspectionSnapshotChild.ts", import.meta.url))

// pass the selected paths and resource limits to the archive reader
export type SnapshotArchiveRequest = ArchiveReadLimits & { filePaths: string[]; memoryLimitBytes: number }

// distinguish readiness, file delivery and the reason for an interrupted read
export type SnapshotArchiveReply =
	| { status: "ready" }
	| { status: "read"; files: [string, string][] }
	| { status: "tooLarge"; reason: string }
	| { status: "failed"; reason: string }

// select a commit and its modules or use the whole repository when module paths are null
export type InspectionSnapshotOptions = {
	reader: RepositoryReader
	inspectionKind?: InspectionKind
	topicId: string
	repository: RepositoryName & { githubRepositoryId: number; visibility: string }
	commitSha: string
	modulePaths: string[] | null
}

export async function prepareInspectionSnapshot(
	snapshotOptions: Omit<InspectionSnapshotOptions, "topicId"> & { selectedPaths?: string[] },
): Promise<Map<string, string>> {
	// select the paths and read their text from the archive
	const filePaths = snapshotOptions.selectedPaths ?? (await listSnapshotFilePaths(snapshotOptions))
	const { reader: repositoryReader, repository, commitSha } = snapshotOptions
	const archiveFiles = await readArchiveInChildProcess(
		await repositoryReader.readArchive(repository, commitSha),
		filePaths,
	)

	return prepareSourceFiles(archiveFiles, snapshotOptions.inspectionKind)
}
export function prepareSourceFiles(
	snapshotFiles: Map<string, string>,
	inspectionKind?: InspectionKind,
): Map<string, string> {
	// reject binary candidates before caching unfamiliar source languages
	if (inspectionKind === "quality") {
		for (const [snapshotFilePath, sourceText] of snapshotFiles) {
			if (sourceText.includes("\0")) {
				snapshotFiles.delete(snapshotFilePath)
			}
		}

		// keep only valid guides for the cached rulebook
		const rulebookPaths = new Set(readInspectionRulebook(snapshotFiles).map((rulebookEntry) => rulebookEntry.path))
		for (const snapshotFilePath of snapshotFiles.keys()) {
			if (
				isGuideCandidate(snapshotFilePath) &&
				!rulebookPaths.has(snapshotFilePath) &&
				!/(^|\/)readme\./i.test(snapshotFilePath)
			) {
				// remove unselected guides while preserving repository readmes
				snapshotFiles.delete(snapshotFilePath)
			}
		}
	}

	// mask configuration once before the snapshot feeds any excerpt, prompt, report or film
	if (inspectionKind === "performance") {
		redactPerformanceConfigSecrets(snapshotFiles)
	}

	return snapshotFiles
}
/**
 * Returns the paths of the inspectable files at the commit, in the module paths if any are picked.
 */
export async function listSnapshotFilePaths({
	reader: repositoryReader,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
}: Omit<InspectionSnapshotOptions, "topicId">): Promise<string[]> {
	// select all inspectable paths when the scope covers the whole repository
	const treeEntries = await repositoryReader.listTree(repository, commitSha)
	if (modulePaths === null) {
		return toInspectableFiles({ treeEntries, inspectionKind, modulePaths }).files.map(
			(inspectableFile) => inspectableFile.path,
		)
	}

	// assign each file to its selected workspace module
	const manifestTexts = await repositoryReader.readFiles(repository, commitSha, REPOSITORY_MODULE_MANIFEST_PATHS)
	const memberPaths = findWorkspaceMemberPaths({ treeEntries, manifestTexts })
	return toInspectableFiles({ treeEntries, inspectionKind, modulePaths, memberPaths }).files.map(
		(inspectableFile) => inspectableFile.path,
	)
}

// isolate the archive reader from parent credentials and enforce its memory and time limits
async function readArchiveInChildProcess(
	archiveStream: ReadableStream<Uint8Array>,
	filePaths: string[],
): Promise<Map<string, string>> {
	// give the child a temporary directory for the duration of the read
	const temporaryFolder = mkdtempSync(join(tmpdir(), "inspection-snapshot-"))
	try {
		const archiveFileEntries = await runChildProcessRequest({
			scriptPath: CHILD_PROCESS_PATH,
			request: { ...INSPECTION_ARCHIVE_LIMITS, filePaths, memoryLimitBytes: SNAPSHOT_MEMORY_LIMIT_BYTES },
			stdin: archiveStream,
			env: toChildProcessEnvironment(temporaryFolder, []),
			timeLimitMs: SNAPSHOT_TIME_LIMIT_MS,
			killSignal: "SIGKILL",
			toResult: toSnapshotFiles,
			toTimeLimitError: () => new Error("the repository's archive was not read before its time limit"),
			toExitError,
		})
		return new Map(archiveFileEntries)
	} finally {
		rmSync(temporaryFolder, { recursive: true, force: true })
	}
}

// return the selected files or propagate the read error
function toSnapshotFiles(archiveReply: Exclude<SnapshotArchiveReply, { status: "ready" }>): [string, string][] {
	if (archiveReply.status === "read") {
		return archiveReply.files
	}
	throw archiveReply.status === "tooLarge"
		? new ArchiveTooLargeError(archiveReply.reason)
		: new Error(archiveReply.reason)
}

// treat a killed archive reader as an oversized snapshot
function toExitError({ exitCode, signalCode }: { exitCode: number; signalCode: Bun.Subprocess["signalCode"] }): Error {
	if (signalCode === "SIGKILL") {
		return new ArchiveTooLargeError("the repository's archive passed the memory limit")
	}
	return new Error(`the snapshot's child process exited with code ${exitCode}`)
}
