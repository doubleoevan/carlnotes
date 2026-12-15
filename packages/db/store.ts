import { toResourceContentKey } from "./storedObjectKeys"

// object storage through Bun's built-in S3 client the S3_* env values alone select: the uploads, the reads,
// the object keys, deleteStoredObject, and the pending object deletions

import { createWriteStream } from "node:fs"
import { pipeline } from "node:stream/promises"
import { toChunks } from "@carlnotes/contracts/arrays"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { and, eq, gt, inArray, like, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { pendingObjectDeletions } from "./schema/storage"

export { MAX_KEY_FILENAME_CHARS, toAttachmentKey, toChatAttachmentKey, toChatRoomAttachmentKey } from "./attachmentKeys"
export {
	toDashboardShareImageKey,
	toFaviconKey,
	toLinkPreviewImageKey,
	toMcpViewBundleKey,
	toPodcastEpisodeAudioKey,
	toPodcastEpisodeChapterClipKey,
	toPodcastEpisodeChapterKey,
	toResourceContentKey,
	toResourceImageKey,
	toTopicPostDiscussionAudioKey,
	toTopicPostDiscussionSpeechKey,
} from "./storedObjectKeys"

// how many keys one insert records, and how many objects are deleted at once
const PENDING_OBJECT_DELETION_BATCH_SIZE = 500
const OBJECT_DELETE_CONCURRENCY = 10

// how long the sweep waits before it deletes an uploaded object with no row
const UPLOAD_GRACE_MS = 60 * 60 * 1000

// the keys to record on the caller's transaction, and when the sweep may first try them. the default is at once
export type RecordPendingObjectDeletionsOptions = { handle: DbHandle; objectKeys: string[]; nextTryAt?: Date }

// upload an attachment's bytes to object storage under the given key, tagged with its content type
export async function uploadAttachment(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
	await bucket().write(key, bytes, { type: contentType })
}

/**
 * Records object keys as pending deletions on the caller's transaction, in batches. A key already pending stays as
 * it is.
 */
export async function recordPendingObjectDeletions({
	handle,
	objectKeys,
	nextTryAt,
}: RecordPendingObjectDeletionsOptions): Promise<void> {
	for (const objectKeyBatch of toChunks(objectKeys, PENDING_OBJECT_DELETION_BATCH_SIZE)) {
		// insert one batch, keeping any key already pending
		const pendingObjectDeletionRows = objectKeyBatch.map((objectKey) => ({ objectKey, nextTryAt }))
		await handle.insert(pendingObjectDeletions).values(pendingObjectDeletionRows).onConflictDoNothing()
	}
}

/**
 * Records an upload's key as a pending deletion that the sweep may first try after the upload grace period.
 */
export function recordPendingObjectDeletionBeforeUpload(objectKey: string): Promise<void> {
	return recordPendingObjectDeletions({
		handle: db,
		objectKeys: [objectKey],
		nextTryAt: new Date(Date.now() + UPLOAD_GRACE_MS),
	})
}

/**
 * Clears a key's pending deletion on the caller's transaction.
 */
export async function clearPendingObjectDeletion(objectKey: string, handle: DbHandle = db): Promise<void> {
	await handle.delete(pendingObjectDeletions).where(eq(pendingObjectDeletions.objectKey, objectKey))
}

/**
 * Clears the pending deletions of several keys at once, on the caller's transaction if there is one. No key clears
 * nothing. Returns how many keys were pending.
 */
export async function clearPendingObjectDeletions(objectKeys: string[], handle: DbHandle = db): Promise<number> {
	let clearedKeyCount = 0
	for (const objectKeyBatch of toChunks(objectKeys, PENDING_OBJECT_DELETION_BATCH_SIZE)) {
		// clear one batch, and count the keys that were pending
		const clearedKeyRows = await handle
			.delete(pendingObjectDeletions)
			.where(inArray(pendingObjectDeletions.objectKey, objectKeyBatch))
			.returning({ objectKey: pendingObjectDeletions.objectKey })
		clearedKeyCount += clearedKeyRows.length
	}
	return clearedKeyCount
}

/**
 * Returns the keys after a prefix that are still inside their upload grace: uploaded, not yet named by a save, and
 * not yet due for the sweep.
 */
export async function loadUploadKeysInGrace(keyPrefix: string): Promise<string[]> {
	// the prefix matches as written, with like's own wildcards escaped
	const keyPattern = `${keyPrefix.replace(/[\\%_]/g, "\\$&")}%`
	const uploadKeyRows = await db
		.select({ objectKey: pendingObjectDeletions.objectKey })
		.from(pendingObjectDeletions)
		.where(and(like(pendingObjectDeletions.objectKey, keyPattern), gt(pendingObjectDeletions.nextTryAt, new Date())))
	return uploadKeyRows.map((uploadKeyRow) => uploadKeyRow.objectKey)
}

/**
 * Returns the object keys among rows whose key may be null, such as a chat room attachment still uploading.
 */
export function toStoredObjectKeys(rows: { objectKey: string | null }[]): string[] {
	return rows.map((row) => row.objectKey).filter((objectKey): objectKey is string => objectKey !== null)
}

/**
 * Deletes a stored object and returns whether the bucket accepted the delete. An object already gone counts as
 * deleted. A success clears the key's pending row. A failure is logged and written to the pending row with the next
 * try time pushed back. A failed pending row write is logged, and nothing is thrown.
 */
export async function deleteStoredObject(objectKey: string): Promise<boolean> {
	// delete the object, keeping a failure for the pending row
	let deleteError: unknown = null
	try {
		await bucket().delete(objectKey)
	} catch (error) {
		console.error(`stored object delete failed for ${objectKey}`, error)
		deleteError = error
	}

	// write the outcome to the pending row, and log a failed write
	try {
		await savePendingObjectDeletionOutcome(objectKey, deleteError)
	} catch (error) {
		console.error(`pending object deletion write failed for ${objectKey}`, error)
	}
	return deleteError === null
}

// a stored object as a listing returns it: its key, and when it was last written, if the listing says
export type ListedStoredObject = { key: string; lastModified: Date | null }

/**
 * Returns the keys of every stored object under a prefix.
 */
export async function listStoredObjectKeys(keyPrefix: string): Promise<string[]> {
	return (await listStoredObjects(keyPrefix)).map((storedObject) => storedObject.key)
}

/**
 * Returns every stored object under a prefix with when it was last written.
 */
async function listStoredObjects(keyPrefix: string): Promise<ListedStoredObject[]> {
	// Full listings remain available for explicit deletions.
	const objects: ListedStoredObject[] = []
	let startAfter: string | undefined

	// read one page at a time until a page names no next key
	do {
		const page = await listStoredObjectPage(keyPrefix, startAfter)
		objects.push(...page.objects)
		startAfter = page.nextKey
	} while (startAfter)
	return objects
}

// One storage listing request. The last key remains a valid boundary after deletion.
export async function listStoredObjectPage(
	keyPrefix: string,
	startAfter?: string,
): Promise<{ objects: ListedStoredObject[]; nextKey?: string }> {
	const page = await bucket().list({ prefix: keyPrefix, startAfter })
	const objects = (page.contents ?? []).map(({ key, lastModified }) => ({
		key,
		lastModified: lastModified ? new Date(lastModified) : null,
	}))
	return { objects, nextKey: page.isTruncated ? objects.at(-1)?.key : undefined }
}

/**
 * Deletes stored objects that a listing found, a few at a time, with no pending row, because the next listing finds a
 * failed one again. Returns the keys whose delete failed.
 */
export async function deleteListedStoredObjects(objectKeys: string[]): Promise<string[]> {
	// each delete that fails is kept, and the others go on
	const failedKeys: string[] = []
	await runWithConcurrency(objectKeys, OBJECT_DELETE_CONCURRENCY, async (objectKey) => {
		await bucket()
			.delete(objectKey)
			.catch(() => failedKeys.push(objectKey))
	})
	return failedKeys
}

/**
 * Deletes stored objects a few at a time, without rejecting. A failed delete is logged and written to its pending row.
 */
export async function deleteStoredObjects(objectKeys: string[]): Promise<void> {
	await runWithConcurrency(objectKeys, OBJECT_DELETE_CONCURRENCY, deleteStoredObject)
}

/**
 * Deletes the stored objects among these keys that are still pending deletion, read on the caller's transaction. The
 * first key is deleted before the others, and a failed first delete keeps every object. Each deleted key is recorded
 * as pending again for the upload grace period, so a save that names the same keys clears a row and can tell that its
 * objects may be gone.
 */
export async function deletePendingStoredObjects(objectKeys: string[], handle: DbHandle): Promise<void> {
	// the keys still pending, in the order given. a save that named these keys since then cleared their rows
	const pendingKeyRows =
		objectKeys.length > 0
			? await handle
					.select({ objectKey: pendingObjectDeletions.objectKey })
					.from(pendingObjectDeletions)
					.where(inArray(pendingObjectDeletions.objectKey, objectKeys))
			: []

	// the first of those keys, and the others
	const pendingObjectKeys = new Set(pendingKeyRows.map((pendingKeyRow) => pendingKeyRow.objectKey))
	const [firstObjectKey, ...otherObjectKeys] = objectKeys.filter((objectKey) => pendingObjectKeys.has(objectKey))

	// a failed first delete keeps every object, and the first key stays pending for the sweep
	if (!firstObjectKey || !(await deleteStoredObject(firstObjectKey))) {
		return
	}

	// delete the others, then record every key again. a key whose delete failed keeps its own pending row
	await deleteStoredObjects(otherObjectKeys)
	await recordPendingObjectDeletions({
		handle,
		objectKeys: [firstObjectKey, ...otherObjectKeys],
		nextTryAt: new Date(Date.now() + UPLOAD_GRACE_MS),
	})
}

// clear the pending row of a deleted object, or raise a pending key's attempt count, save the failure, and push the
// next try back by a doubling delay up to a day
async function savePendingObjectDeletionOutcome(objectKey: string, deleteError: unknown): Promise<void> {
	// clear the pending row of a deleted object
	if (deleteError === null) {
		await clearPendingObjectDeletion(objectKey)
		return
	}

	// save the failure and push back the next try
	const lastError = (deleteError instanceof Error ? deleteError.message : String(deleteError)).slice(0, 500)
	await db
		.update(pendingObjectDeletions)
		.set({
			attemptCount: sql`${pendingObjectDeletions.attemptCount} + 1`,
			lastError,
			nextTryAt: sql`now() + make_interval(mins => least(power(2, ${pendingObjectDeletions.attemptCount} + 1), 1440)::integer)`,
		})
		.where(eq(pendingObjectDeletions.objectKey, objectKey))
}

// whether a stored object exists
export async function attachmentExists(attachmentKey: string): Promise<boolean> {
	return bucket().exists(attachmentKey)
}

/**
 * Returns a stored object's byte size, or null if no object is stored under the key.
 */
export async function loadStoredObjectByteSize(objectKey: string): Promise<number | null> {
	const storedObject = bucket().file(objectKey)
	return (await storedObject.exists()) ? (await storedObject.stat()).size : null
}

// read a stored attachment as a byte stream, so the whole file doesn't sit in memory
export function attachmentStream(attachmentKey: string): ReadableStream {
	return bucket().file(attachmentKey).stream()
}

// read one byte range of a stored attachment, with the end exclusive
export function attachmentRangeStream(attachmentKey: string, start: number, end: number): ReadableStream {
	return bucket().file(attachmentKey).slice(start, end).stream()
}

// read a stored attachment's raw bytes, for work that needs the whole file
export async function getAttachmentBytes(attachmentKey: string): Promise<Uint8Array> {
	return new Uint8Array(await bucket().file(attachmentKey).arrayBuffer())
}

/**
 * Opens a sized poster in one GET. Only a missing object permits the original poster as a fallback.
 */
export async function openStoredImage(objectKey: string): Promise<ReadableStream<Uint8Array> | null> {
	return (await openStoredObject(objectKey))?.body ?? null
}

type ReplaceStoredObjectOptions = { objectKey: string; bytes: Uint8Array; etag: string; contentType?: string }

/**
 * Replaces only the version that supplied the ETag.
 */
export async function replaceStoredObject({
	objectKey,
	bytes,
	etag,
	contentType = "application/octet-stream",
}: ReplaceStoredObjectOptions): Promise<boolean> {
	const url = bucket().file(objectKey).presign({ method: "PUT", expiresIn: 60 })
	const response = await fetch(url, {
		method: "PUT",
		headers: { "If-Match": etag, "Content-Type": contentType },
		body: new Uint8Array(bytes),
		redirect: "error",
	})
	await response.body?.cancel()

	// A missing or different version must never be overwritten.
	if ([404, 409, 412].includes(response.status)) {
		return false
	}
	if (!response.ok) {
		throw new Error(`Object replacement returned HTTP ${response.status}`)
	}
	return true
}

/**
 * Reads an object's headers and bytes from the same version in storage.
 */
export async function openStoredObject(objectKey: string): Promise<Response | null> {
	// request uncompressed bytes so R2 returns a strong ETag for If-Match
	const signedObjectReadUrl = bucket().file(objectKey).presign({ method: "GET", expiresIn: 60 })
	const storedObjectResponse = await fetch(signedObjectReadUrl, {
		headers: { "Accept-Encoding": "identity" },
		redirect: "error",
	})
	if (storedObjectResponse.ok && storedObjectResponse.body) {
		return storedObjectResponse
	}

	// a missing object is null, and any other failure throws an error
	await storedObjectResponse.body?.cancel()
	if (storedObjectResponse.status === 404) {
		return null
	}
	throw new Error(`Object storage returned HTTP ${storedObjectResponse.status}`)
}

// upload a Resource's fetched Markdown to object storage, returning its key and byte size for the resource row
export async function uploadResourceContent(
	resourceId: string,
	markdown: string,
): Promise<{ contentKey: string; bytes: number }> {
	// write the Markdown under the resource's content key, then report the content key and size to store on the row
	const contentKey = toResourceContentKey(resourceId)
	const body = new TextEncoder().encode(markdown)
	await bucket().write(contentKey, body, { type: "text/markdown" })
	return { contentKey, bytes: body.byteLength }
}

// read a Resource's stored Markdown back to score a reused or revalidated Resource
export async function getResourceContent(contentKey: string, maxChars?: number): Promise<string> {
	// UTF-8 needs at most three bytes per UTF-16 unit, plus a possible leading BOM and a split surrogate pair.
	const file = bucket().file(contentKey)
	return maxChars === undefined ? file.text() : file.slice(0, 3 * maxChars + 6).text()
}

// how long a presigned podcast episode file url works. the url only has to last until a download or a playback starts
export const PODCAST_EPISODE_FILE_URL_LIFETIME_SECONDS = 60 * 60

// a podcast episode object's key, the local file, and the file's content type
type UploadPodcastEpisodeFileOptions = { key: string; filePath: string; contentType: string; signal?: AbortSignal }

// upload a local file to object storage under a podcast episode key, streamed instead of read into memory
export async function uploadPodcastEpisodeFile({
	key,
	filePath,
	contentType,
	signal,
}: UploadPodcastEpisodeFileOptions): Promise<void> {
	signal?.throwIfAborted()
	const file = Bun.file(filePath)
	if (signal) {
		// Cancelling the source stream also stops reading a large film from disk while the upload is in flight.
		await bucket().write(key, new Response(file.stream().pipeThrough(new TransformStream(), { signal })), {
			type: contentType,
		})
	} else {
		await bucket().write(key, file, { type: contentType })
	}
	signal?.throwIfAborted()
}

// a podcast episode object's key, and the local file to write it to
type DownloadPodcastEpisodeFileOptions = { key: string; filePath: string; signal?: AbortSignal }

// download a stored podcast episode object to a local file, streamed instead of read into memory
export async function downloadPodcastEpisodeFile({
	key,
	filePath,
	signal,
}: DownloadPodcastEpisodeFileOptions): Promise<void> {
	signal?.throwIfAborted()
	await pipeline(bucket().file(key).stream(), createWriteStream(filePath), { signal })
}

// a presigned url that reads a Podcast Episode's audio, film, or captions from object storage, with range requests
export function toPodcastEpisodeFileUrl(objectKey: string): string {
	return bucket().file(objectKey).presign({ expiresIn: PODCAST_EPISODE_FILE_URL_LIFETIME_SECONDS, method: "GET" })
}

// build the S3 client from env, throwing if any value is unset
function bucket(): Bun.S3Client {
	// every S3_* value is required. a missing one fails loudly
	const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = Bun.env
	if (!S3_ENDPOINT || !S3_REGION || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
		throw new Error(
			"S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY must be set to store attachments",
		)
	}
	// the endpoint is a configuration, so the same code can target Cloudflare R2, MinIO, or AWS S3
	return new Bun.S3Client({
		endpoint: S3_ENDPOINT,
		region: S3_REGION,
		bucket: S3_BUCKET,
		accessKeyId: S3_ACCESS_KEY_ID,
		secretAccessKey: S3_SECRET_ACCESS_KEY,
	})
}
