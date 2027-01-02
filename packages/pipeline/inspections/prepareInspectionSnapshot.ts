// prepare one commit in a memory-limited child and keep repository text in memory without running or importing it
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { toInspectableFiles } from "./inspectableFiles"
import { type ArchiveReadLimits, ArchiveTooLargeError, INSPECTION_ARCHIVE_LIMITS } from "./inspectionArchive"
import { toFileSizeLimitBytes } from "./inspectionFileRules"
import { isGuideCandidate } from "./inspectionKindFiles"
import { readInspectionRulebook } from "./inspectionRulebook"
import { listUnreadNpmFiles, skillMetadataPaths } from "./inspectionSkillMetadata"
import { isPythonDeclarationFile } from "./packageManifestPaths"
import { readInspectionTree } from "./readInspectionTree"
import { findWorkspaceMemberPaths, REPOSITORY_MODULE_MANIFEST_PATHS } from "./repositoryModules"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"
import { findSecretValues, redactSecretValues } from "./secretValues"
import { readSnapshotStream } from "./snapshotStream"
import { hasUnreadableSwiftSettings } from "./swiftSettings"

// identify configuration files that may supply excerpts to prompts and films
const PERFORMANCE_CONFIG_PATH =
	/(?:\.(?:jsonc?|ya?ml|toml|tf|ini|conf|cfg|properties|xml|config|props|targets|\w+proj)|(?:Dockerfile|Procfile|Jenkinsfile)(?:\.[^/]*)?)$/i

/**
 * Redacts configuration secrets before the snapshot supplies excerpts.
 */
export function redactPerformanceConfigSecrets(snapshotFiles: Map<string, string>): void {
	for (const [snapshotFilePath, sourceText] of snapshotFiles) {
		// search with the path, because some settings count only in a file of their type
		const isConfigFile = PERFORMANCE_CONFIG_PATH.test(snapshotFilePath)
		const secretValues = isConfigFile ? findSecretValues(sourceText, snapshotFilePath) : []
		if (secretValues.length) {
			snapshotFiles.set(snapshotFilePath, redactSecretValues(sourceText, secretValues))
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

// Distinguish readiness and completion from an interrupted read.
export type SnapshotArchiveReply =
	| { status: "ready" }
	| { status: "read" }
	| { status: "tooLarge"; reason: string }
	| { status: "failed"; reason: string }

// select a commit and its modules or use the whole repository when module paths are null
export type InspectionSnapshotOptions = {
	reader: RepositoryReader
	skillFiles?: Map<string, string>
	selectSkillPaths?: (paths: string[]) => void
	onMissing?: (paths: string[]) => void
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
	const collectMemory = createMemoryCollection()
	let extra: string[] = []
	const filePaths =
		snapshotOptions.selectedPaths ??
		(await listSnapshotFilePaths({
			...snapshotOptions,
			selectSkillPaths: (paths) => {
				extra = paths
			},
		}))
	const { reader: repositoryReader, repository, commitSha } = snapshotOptions
	let failure: unknown
	// keep the archive error until the individual reads finish.
	const archiveFiles = await (async () => {
		try {
			return await readArchiveInChildProcess(await repositoryReader.readArchive(repository, commitSha), [
				...filePaths,
				...extra,
			])
		} catch (error) {
			// try pinned file reads before reporting the archive failure.
			failure = error
			return new Map<string, string>()
		}
	})()
	// Never retry an optional path with a repository request.
	for (const path of extra) {
		const text = archiveFiles.get(path)
		if (text && !text.includes("\0")) {
			snapshotOptions.skillFiles?.set(path, text)
		}
		archiveFiles.delete(path)
	}
	const missingFilePaths = filePaths.filter((path) => !archiveFiles.has(path))

	// recover individual files at the same pin without expanding archive or request limits.
	for (const path of missingFilePaths.slice(0, 64)) {
		const text = (await repositoryReader.readFiles(repository, commitSha, [path]).catch(() => null))?.get(path)
		if (text !== undefined) {
			archiveFiles.set(path, text)
		}
	}
	// reject a wholly unreadable selection.
	if (!archiveFiles.size && filePaths.length) {
		throw failure ?? new Error("Inspection source unavailable")
	}
	// Report unreadable settings with missing paths before anything enters a reusable snapshot.
	for (const [path, text] of archiveFiles) {
		if (hasUnreadableSwiftSettings(path, text)) {
			archiveFiles.delete(path)
		}
	}
	// Report only paths that remain missing after recovery.
	const omittedFilePaths = filePaths.filter((path) => !archiveFiles.has(path))
	if (omittedFilePaths.length) {
		snapshotOptions.onMissing?.(omittedFilePaths)
	}
	const snapshotFiles = prepareSourceFiles(archiveFiles, snapshotOptions.inspectionKind)

	// let go of the stream's bytes before the read starts
	collectMemory()
	return snapshotFiles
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
				// Preserve dependency inputs even when their extension also matches guide files.
				!isPythonDeclarationFile(snapshotFilePath) &&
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
 * Returns the paths of the inspectable files at the commit, in the module paths if any are picked, and of the designer
 * files that link their code.
 */
export async function listSnapshotFilePaths({
	reader: repositoryReader,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
	onMissing,
	skillFiles,
	selectSkillPaths,
}: Omit<InspectionSnapshotOptions, "topicId">): Promise<string[]> {
	// select all inspectable paths when the scope covers the whole repository
	const treeEntries = await readInspectionTree(repositoryReader, repository, commitSha)
	// Apply the same omission rules to the entire repository and to selected workspaces.
	const selection =
		modulePaths === null
			? toInspectableFiles({ treeEntries, inspectionKind, modulePaths })
			: toInspectableFiles({
					treeEntries,
					inspectionKind,
					modulePaths,
					memberPaths: findWorkspaceMemberPaths({
						treeEntries,
						manifestTexts: await repositoryReader.readFiles(repository, commitSha, REPOSITORY_MODULE_MANIFEST_PATHS),
					}),
				})
	if (selection.omittedPaths?.length) {
		onMissing?.(selection.omittedPaths)
	}
	// Collect optional metadata from this archive without changing the selection.
	const paths = [...selection.files, ...selection.designerFiles].map((file) => file.path)
	if (skillFiles) {
		const skillFilePaths = skillMetadataPaths(treeEntries, paths)
		selectSkillPaths?.(skillFilePaths)
		// Store an empty text for each unread npm file, so no package is looked up above the file.
		for (const unreadFilePath of listUnreadNpmFiles(treeEntries, [...paths, ...skillFilePaths])) {
			skillFiles.set(unreadFilePath, "")
		}
	}
	return paths
}

// isolate the archive reader from parent credentials and enforce its memory and time limits
export async function readArchiveInChildProcess(
	archiveStream: ReadableStream<Uint8Array>,
	filePaths: string[],
): Promise<Map<string, string>> {
	// give the child a temporary directory for the duration of the read
	const temporaryFolder = mkdtempSync(join(tmpdir(), "inspection-snapshot-"))
	const files = new Map<string, string>()
	let filesRead: Promise<void> | undefined
	try {
		await runChildProcessRequest({
			scriptPath: CHILD_PROCESS_PATH,
			request: { ...INSPECTION_ARCHIVE_LIMITS, filePaths, memoryLimitBytes: SNAPSHOT_MEMORY_LIMIT_BYTES },
			stdin: archiveStream,
			env: toChildProcessEnvironment(temporaryFolder, []),
			timeLimitMs: SNAPSHOT_TIME_LIMIT_MS,
			readOutput: (childOutput) => {
				filesRead = keepSelectedFiles({ output: childOutput, filePaths, files })
			},
			toResult: checkArchiveReply,
			toTimeLimitError: () => new Error("the repository's archive was not read before its time limit"),
			toExitError,
		})
		await filesRead
	} catch (error) {
		// keep the files that arrived before a watchdog exit. rethrow the error if no file arrived
		await filesRead
		if (!files.size) {
			throw error
		}
	} finally {
		// delete the child's own files no matter how the read ended
		rmSync(temporaryFolder, { recursive: true, force: true })
	}
	return files
}

// keep the first complete copy of each selected file up to the end of the output or the point where the output was cut
async function keepSelectedFiles({
	output,
	filePaths,
	files,
}: {
	output: ReadableStream<Uint8Array>
	filePaths: string[]
	files: Map<string, string>
}): Promise<void> {
	const selectedPaths = new Set(filePaths)
	const collectMemory = createMemoryCollection()
	try {
		for await (const [path, text] of readSnapshotStream(output)) {
			// enforce the per-file limit before accepting a path from the child
			if (Buffer.byteLength(text) <= toFileSizeLimitBytes(path) && selectedPaths.delete(path)) {
				files.set(path, text)
			}

			// let go of the stream's bytes and the memory that an earlier Inspection left as the files arrive
			collectMemory()
		}
	} catch {
		// a file that was cut short is recovered or recorded as missing with every other path that did not arrive
	}
}

// Propagate a terminal error when the child could not finish the archive.
function checkArchiveReply(archiveReply: Exclude<SnapshotArchiveReply, { status: "ready" }>): void {
	if (archiveReply.status === "read") {
		return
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
