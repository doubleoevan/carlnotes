// an Inspection's snapshot: the inspectable files of one commit, picked by the module paths, stored as one encrypted
// gzipped tar in object storage. the writer reads the repository's archive in a child process under a memory limit, and
// the reader holds a snapshot's files in memory as text by path. nothing from a repository is written to a disk, run, or
// imported
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toInspectionSnapshotKey } from "@carlnotes/db/inspectionObjectKeys"
import { attachmentExists, getAttachmentBytes, uploadAttachment } from "@carlnotes/db/store"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { INSPECTABLE_FILE_RULES_VERSION, isGuideCandidate, toInspectableFiles } from "./inspectableFiles"
import { type ArchiveReadLimits, ArchiveTooLargeError, INSPECTION_ARCHIVE_LIMITS } from "./inspectionArchive"
import { readInspectionRulebook } from "./inspectionRulebook"
import { findWorkspaceMemberPaths, REPOSITORY_MODULE_MANIFEST_PATHS } from "./repositoryModules"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"
import { redactSecretValues } from "./secretValues"

// configuration files that may supply excerpts to prompts and films
const PERFORMANCE_CONFIG_PATH =
	/(?:\.(?:jsonc?|ya?ml|toml|tf|ini|conf|cfg|properties|xml)|(?:Dockerfile|Procfile|Jenkinsfile)(?:\.[^/]*)?)$/i

/**
 * Redacts configuration secrets before the snapshot supplies excerpts.
 */
export function redactPerformanceConfigSecrets(files: Map<string, string>): void {
	for (const [path, text] of files) {
		if (PERFORMANCE_CONFIG_PATH.test(path)) {
			files.set(path, redactSecretValues(text))
		}
	}
}

// the most resident memory the child process may take. it holds the kept files' text, which the inspection size limit
// bounds, beside the tar reader's buffers
const SNAPSHOT_MEMORY_LIMIT_BYTES = 768 * 1024 * 1024

// how long the child process may read an archive, inside the storeInspectionSnapshot activity's 10 minutes
const SNAPSHOT_TIME_LIMIT_MS = 9 * 60 * 1000

// the file the child process runs, beside this one
const CHILD_PROCESS_PATH = Bun.fileURLToPath(new URL("./inspectionSnapshotChild.ts", import.meta.url))

// what the child process is asked: the paths to keep, the archive's limits, and the most memory it may take
export type SnapshotArchiveRequest = ArchiveReadLimits & { filePaths: string[]; memoryLimitBytes: number }

// what the child process says: that it is ready, the kept files' text by path, or why the read stopped
export type SnapshotArchiveReply =
	| { status: "ready" }
	| { status: "read"; files: [string, string][] }
	| { status: "tooLarge"; reason: string }
	| { status: "failed"; reason: string }

// a snapshot names its Topic, its repository with the repository's visibility, its commit, and its module paths, which
// null leaves as the whole repository
export type InspectionSnapshotOptions = {
	reader: RepositoryReader
	inspectionKind?: InspectionKind
	topicId: string
	repository: RepositoryName & { githubRepositoryId: number; visibility: string }
	commitSha: string
	modulePaths: string[] | null
}

/**
 * Returns the hash a snapshot's key holds: of the sorted module paths and the version of the inspectable file rules, so
 * that a change to either writes a new snapshot.
 */
export function toModulePathsHash(modulePaths: string[] | null, policy: number | InspectionKind = 1): string {
	// Quote, baseline and checkpoint keys for other kinds retain their original selection version.
	const rulesVersion =
		typeof policy === "number" ? policy : policy === "performance" ? INSPECTABLE_FILE_RULES_VERSION.performance : 1
	const hashed = JSON.stringify({ modulePaths: modulePaths?.toSorted() ?? null, rulesVersion })
	return new Bun.CryptoHasher("sha256").update(hashed).digest("hex")
}

/**
 * Writes the snapshot unless it is already stored. Rejects with ArchiveTooLargeError past the archive's limits.
 */
export async function storeInspectionSnapshot(snapshotOptions: InspectionSnapshotOptions): Promise<void> {
	if (await attachmentExists(toSnapshotKey(snapshotOptions))) {
		return
	}
	await writeInspectionSnapshot(snapshotOptions)
}

/**
 * Returns the snapshot's files as text by path, from storage, or from the archive with the snapshot written again if
 * none is stored. Rejects with ArchiveTooLargeError past the archive's limits.
 */
export async function readInspectionSnapshot(snapshotOptions: InspectionSnapshotOptions): Promise<Map<string, string>> {
	// a missing snapshot is written again, and its files are returned with no second read
	const snapshotKey = toSnapshotKey(snapshotOptions)
	if (!(await attachmentExists(snapshotKey))) {
		return writeInspectionSnapshot(snapshotOptions)
	}

	// decrypt and unpack the stored tar in memory. a snapshot stored before snapshots were encrypted reads as it is
	const archiveFiles = await new Bun.Archive(decryptPrivateBytes(await getAttachmentBytes(snapshotKey))).files()
	const texts = await Promise.all([...archiveFiles.values()].map((archiveFile) => archiveFile.text()))
	return new Map([...archiveFiles.keys()].map((path, i) => [path, texts[i] ?? ""]))
}

// the snapshot's object key
function toSnapshotKey({
	topicId,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
}: InspectionSnapshotOptions): string {
	return toInspectionSnapshotKey({
		githubRepositoryId: repository.githubRepositoryId,
		repositoryVisibility: repository.visibility,
		topicId,
		commitSha,
		modulePathsHash: toModulePathsHash(
			modulePaths,
			inspectionKind && inspectionKind !== "security" ? INSPECTABLE_FILE_RULES_VERSION[inspectionKind] : undefined,
		),
	})
}

// read the archive's inspectable files in a child process, store them as the snapshot, and return them
async function writeInspectionSnapshot(snapshotOptions: InspectionSnapshotOptions): Promise<Map<string, string>> {
	// the paths to keep, then their text from the archive
	const filePaths = await listSnapshotFilePaths(snapshotOptions)
	const { reader, repository, commitSha } = snapshotOptions
	const files = await readArchiveInChildProcess(await reader.readArchive(repository, commitSha), filePaths)

	// Reject binary and invalid UTF-8 candidates before caching unfamiliar source languages.
	if (snapshotOptions.inspectionKind === "quality") {
		for (const [path, text] of files) {
			if (text.includes("\0") || text.includes("\uFFFD")) {
				files.delete(path)
			}
		}

		// Only valid documents can contribute links to the cached rulebook.
		const guides = new Set(readInspectionRulebook(files).map((entry) => entry.path))
		for (const path of files.keys()) {
			if (isGuideCandidate(path) && !guides.has(path) && !/(^|\/)readme\./i.test(path)) {
				files.delete(path)
			}
		}
	}
	// Mask configuration once before the snapshot feeds any excerpt, prompt, report or film.
	if (snapshotOptions.inspectionKind === "performance") {
		redactPerformanceConfigSecrets(files)
	}

	// pack the kept files in memory and store them encrypted
	const snapshotBytes = await new Bun.Archive(Object.fromEntries(files), { compress: "gzip" }).bytes()
	await uploadAttachment(toSnapshotKey(snapshotOptions), encryptPrivateBytes(snapshotBytes), "application/octet-stream")
	return files
}

/**
 * Returns the paths of the inspectable files at the commit, in the module paths if any are picked.
 */
export async function listSnapshotFilePaths({
	reader,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
}: Omit<InspectionSnapshotOptions, "topicId">): Promise<string[]> {
	// the whole repository's inspectable files
	const treeEntries = await reader.listTree(repository, commitSha)
	if (modulePaths === null) {
		return toInspectableFiles({ treeEntries, inspectionKind, modulePaths }).files.map((file) => file.path)
	}

	// the picked modules' files, each file in the one module it belongs to
	const manifestTexts = await reader.readFiles(repository, commitSha, REPOSITORY_MODULE_MANIFEST_PATHS)
	const memberPaths = findWorkspaceMemberPaths({ treeEntries, manifestTexts })
	return toInspectableFiles({ treeEntries, inspectionKind, modulePaths, memberPaths }).files.map((file) => file.path)
}

// read the archive in a child process of its own, which gets the archive on its standard input and none of this
// process's secrets, and is killed past its memory or time limit
async function readArchiveInChildProcess(
	archive: ReadableStream<Uint8Array>,
	filePaths: string[],
): Promise<Map<string, string>> {
	// a folder of the child process's own for the runtime's temporary files, removed after it is stopped
	const temporaryFolder = mkdtempSync(join(tmpdir(), "inspection-snapshot-"))
	try {
		const files = await runChildProcessRequest({
			scriptPath: CHILD_PROCESS_PATH,
			request: { ...INSPECTION_ARCHIVE_LIMITS, filePaths, memoryLimitBytes: SNAPSHOT_MEMORY_LIMIT_BYTES },
			stdin: archive,
			env: toChildProcessEnvironment(temporaryFolder, []),
			timeLimitMs: SNAPSHOT_TIME_LIMIT_MS,
			killSignal: "SIGKILL",
			toResult: toSnapshotFiles,
			toTimeLimitError: () => new Error("the repository's archive was not read before its time limit"),
			toExitError,
		})
		return new Map(files)
	} finally {
		rmSync(temporaryFolder, { recursive: true, force: true })
	}
}

// the kept files of the child process's reply, or the error of a read that stopped
function toSnapshotFiles(reply: Exclude<SnapshotArchiveReply, { status: "ready" }>): [string, string][] {
	if (reply.status === "read") {
		return reply.files
	}
	throw reply.status === "tooLarge" ? new ArchiveTooLargeError(reply.reason) : new Error(reply.reason)
}

// the error of a child process that exited with no reply. a kill is the memory watchdog's, or the kernel's for a
// process that takes too much memory, so the archive is too large for a snapshot
function toExitError({ exitCode, signalCode }: { exitCode: number; signalCode: Bun.Subprocess["signalCode"] }): Error {
	if (signalCode === "SIGKILL") {
		return new ArchiveTooLargeError("the repository's archive passed the memory limit")
	}
	return new Error(`the snapshot's child process exited with code ${exitCode}`)
}
