import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toInspectionSnapshotKey } from "@carlnotes/db/inspectionObjectKeys"
import { attachmentExists, getAttachmentBytes, uploadAttachment } from "@carlnotes/db/store"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { INSPECTABLE_FILE_RULES_VERSION } from "./inspectableFiles"
import { type InspectionSnapshotOptions, prepareInspectionSnapshot } from "./prepareInspectionSnapshot"

export {
	type InspectionSnapshotOptions,
	listSnapshotFilePaths,
	redactPerformanceConfigSecrets,
} from "./prepareInspectionSnapshot"
/**
 * Returns the hash a snapshot's key holds: of the sorted module paths and the version of the inspectable file rules, so
 * that a change to either writes a new snapshot.
 */
export function toModulePathsHash(modulePaths: string[] | null, policy: number | InspectionKind = 1): string {
	// Quote, baseline and checkpoint keys for other kinds retain their original selection version.
	const rulesVersion = typeof policy === "number" ? policy : policy === "performance" ? 2 : 1
	const hashed = JSON.stringify({ modulePaths: modulePaths?.toSorted() ?? null, rulesVersion })
	return new Bun.CryptoHasher("sha256").update(hashed).digest("hex")
}

/**
 * Writes the snapshot unless it is already stored. Keeps complete files from a bounded archive read.
 */
export async function storeInspectionSnapshot(snapshotOptions: InspectionSnapshotOptions): Promise<void> {
	if (await attachmentExists(toSnapshotKey(snapshotOptions))) {
		return
	}
	await writeInspectionSnapshot(snapshotOptions)
}

/**
 * Returns the snapshot's files as text by path, from storage, or from the archive with the snapshot written again if
 * none is stored. Keeps complete files from a bounded archive read.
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
		modulePathsHash: inspectionKind
			? snapshotSelectionKey(inspectionKind, modulePaths)
			: toModulePathsHash(modulePaths),
	})
}

// read the archive's inspectable files in a child process, store them as the snapshot, and return them
async function writeInspectionSnapshot(snapshotOptions: InspectionSnapshotOptions): Promise<Map<string, string>> {
	// keep a partial archive out of the reusable snapshot cache.
	let incomplete = false
	const snapshotFiles = await prepareInspectionSnapshot({
		...snapshotOptions,
		onMissing: (paths) => {
			incomplete = true
			snapshotOptions.onMissing?.(paths)
		},
	})
	if (incomplete) {
		return snapshotFiles
	}
	// pack the kept files in memory and store them encrypted
	const snapshotBytes = await new Bun.Archive(Object.fromEntries(snapshotFiles), { compress: "gzip" }).bytes()
	await uploadAttachment(toSnapshotKey(snapshotOptions), encryptPrivateBytes(snapshotBytes), "application/octet-stream")
	return snapshotFiles
}

function snapshotSelectionKey(inspectionKind: InspectionKind, modulePaths: string[] | null): string {
	// Separate archive identity from compatibility of an existing coverage baseline.
	const fileRulesVersion = INSPECTABLE_FILE_RULES_VERSION[inspectionKind]
	if (inspectionKind === "upgrades") {
		return toModulePathsHash(modulePaths, fileRulesVersion)
	}
	const snapshotKey = JSON.stringify([inspectionKind, fileRulesVersion, toModulePathsHash(modulePaths)])
	return new Bun.CryptoHasher("sha256").update(snapshotKey).digest("hex")
}
