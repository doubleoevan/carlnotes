// rotate Inspection snapshots, checkpoints, Topic uploads and private standalone captions
import { requireCurrentEncryptionKey } from "@carlnotes/server/encryptionKeys"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "@carlnotes/server/privateBytes"
import { and, eq, gt, inArray, isNotNull, sql } from "drizzle-orm"
import { db } from "./index"
import {
	INSPECTION_CHECKPOINTS_KEY_PREFIX,
	INSPECTION_SNAPSHOTS_KEY_PREFIX,
	toInspectionCheckpointKeyPrefix,
} from "./inspectionObjectKeys"
import {
	isCaptionEncryptionRequiredSql,
	openProtectedFile,
	type ProtectedFileReference,
	toProtectedFileContentType,
} from "./protectedFiles"
import { inspections } from "./schema/inspections"
import { podcastEpisodes, topicVideos } from "./schema/podcast"
import { attachments } from "./schema/topics"
import { listStoredObjectKeys, openStoredObject, replaceStoredObject } from "./store"

// a pass is complete only when every file is current and none was skipped
export type ObjectRotation = { rotatedCount: number; currentCount: number; skippedCount: number }

/**
 * Encrypts again under the ring's first key every inspection snapshot and checkpoint that another key encrypted or that
 * was stored before they were encrypted. A checkpoint of a Topic whose Inspection is running is skipped, because each
 * step writes it again and a rewrite could put back an older one. A later run rotates it.
 */
export async function rotateInspectionObjects(): Promise<ObjectRotation> {
	// every snapshot and checkpoint
	const objectKeys = [
		...(await listStoredObjectKeys(INSPECTION_SNAPSHOTS_KEY_PREFIX)),
		...(await listStoredObjectKeys(INSPECTION_CHECKPOINTS_KEY_PREFIX)),
	]

	// the checkpoint prefixes of the Topics whose Inspection is running
	const runningInspectionRows = await db
		.selectDistinct({ topicId: inspections.topicId })
		.from(inspections)
		.where(eq(inspections.status, "running"))
	const runningKeyPrefixes = runningInspectionRows.flatMap(({ topicId }) =>
		topicId ? [toInspectionCheckpointKeyPrefix(topicId)] : [],
	)

	// every object is checked against the ring's first key
	const currentKeyId = requireCurrentEncryptionKey().id
	const objectRotation = { rotatedCount: 0, currentCount: 0, skippedCount: 0 }
	for (const objectKey of objectKeys) {
		// leave a running Inspection's checkpoint for a later run
		if (runningKeyPrefixes.some((keyPrefix) => objectKey.startsWith(keyPrefix))) {
			objectRotation.skippedCount += 1
			continue
		}

		// use the same version to verify and conditionally replace an object
		const response = await openStoredObject(objectKey)
		const etag = response?.headers.get("etag")
		if (!response || !etag) {
			await response?.body?.cancel()
			objectRotation.skippedCount += 1
			continue
		}
		// verify the tag even when the marker already names the active key
		const storedBytes = new Uint8Array(await response.arrayBuffer())
		const plainBytes = decryptPrivateBytes(storedBytes)
		if (readPrivateBytesKeyId(storedBytes) === currentKeyId) {
			objectRotation.currentCount++
			continue
		}

		// a new Inspection may already have replaced the checkpoint
		const isObjectReplaced = await replaceStoredObject({ objectKey, bytes: encryptPrivateBytes(plainBytes), etag })
		if (isObjectReplaced) {
			objectRotation.rotatedCount += 1
		} else {
			objectRotation.skippedCount += 1
		}
	}

	return objectRotation
}

const TOPIC_FILE_PAGE_SIZE = 100
type TopicFileKind = "attachments" | "captions"
type TopicFileRotationRow = { id: string; objectKey: string | null; byteSize: number | null }

/**
 * Rotates only the files named by live Topic rows, including earlier render versions and upload attempts.
 */
export async function rotateTopicFiles(kind: TopicFileKind): Promise<ObjectRotation> {
	const fileRotationCounts = { rotatedCount: 0, currentCount: 0, skippedCount: 0 }
	const currentKeyId = requireCurrentEncryptionKey().id
	let afterId: string | undefined
	for (;;) {
		// keep at most one file's bytes and one page of keys in memory
		const fileRows = await loadTopicFilePage(kind, afterId)
		for (const { objectKey, byteSize } of fileRows) {
			if (objectKey) {
				const fileRotationOutcome = await rotateTopicFile({ objectKey, byteSize }, currentKeyId)
				fileRotationCounts[fileRotationOutcome]++
			}
		}
		// advance by the row id even when a file is unavailable
		if (fileRows.length < TOPIC_FILE_PAGE_SIZE) {
			return fileRotationCounts
		}
		afterId = fileRows.at(-1)?.id
	}
}

// a removed object, missing ETag or conditional write conflict needs another pass
async function rotateTopicFile(file: ProtectedFileReference, currentKeyId: string): Promise<keyof ObjectRotation> {
	const openedFile = await openProtectedFile(file)
	if (!openedFile?.etag) {
		return "skippedCount"
	}
	if (openedFile.keyId === currentKeyId) {
		return "currentCount"
	}

	// let a newer version or a concurrent delete win
	const encryptedFileBytes = encryptPrivateBytes(openedFile.bytes)
	const isObjectReplaced = await replaceStoredObject({
		objectKey: file.objectKey,
		bytes: encryptedFileBytes,
		etag: openedFile.etag,
		contentType: toProtectedFileContentType(openedFile.contentType),
	})
	return isObjectReplaced ? "rotatedCount" : "skippedCount"
}

// use the saved caption key and the episode's original Inspection for rebuilds as well as initial renders
function loadTopicFilePage(kind: TopicFileKind, afterId?: string): Promise<TopicFileRotationRow[]> {
	if (kind === "attachments") {
		// failed attachments have queued their objects for deletion
		return db
			.select({ id: attachments.id, objectKey: attachments.objectKey, byteSize: attachments.byteSize })
			.from(attachments)
			.where(and(inArray(attachments.status, ["pending", "ready"]), afterId ? gt(attachments.id, afterId) : undefined))
			.orderBy(attachments.id)
			.limit(TOPIC_FILE_PAGE_SIZE)
	}
	// detached episodes have queued their files for deletion
	return db
		.select({ id: topicVideos.id, objectKey: topicVideos.captionsKey, byteSize: sql<null>`null` })
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.where(
			and(
				isNotNull(topicVideos.captionsKey),
				isNotNull(podcastEpisodes.topicId),
				isCaptionEncryptionRequiredSql,
				afterId ? gt(topicVideos.id, afterId) : undefined,
			),
		)
		.orderBy(topicVideos.id)
		.limit(TOPIC_FILE_PAGE_SIZE)
}
