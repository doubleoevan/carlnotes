// read a whole authenticated file before exposing the first byte to a player, download or extractor
import { TOPIC_ATTACHMENT_MAX_BYTES } from "@carlnotes/contracts/attachmentTypes"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "@carlnotes/server/privateBytes"
import { MAX_PRIVATE_MARKER_LENGTH, PRIVATE_TEXT_OVERHEAD_BYTES } from "@carlnotes/server/privateText"
import { sql } from "drizzle-orm"
import { inspections } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"
import { openStoredObject, uploadAttachment } from "./store"

// use the repository as it was read for this episode. missing Inspection provenance stays private
export const isCaptionEncryptionRequiredSql = sql<boolean>`${podcastEpisodes.kind} = 'inspection' and not exists (
	select 1 from ${inspections} where ${inspections.id} = ${podcastEpisodes.inspectionId}
	and ${inspections.repositoryVisibility} = 'public')`

// reserve room for a full transcript and its cue timings within the same memory bound as an upload
export const TOPIC_VIDEO_CAPTIONS_MAX_BYTES = TOPIC_ATTACHMENT_MAX_BYTES
const ENCRYPTION_FORMAT_PARAMETER = "carlnotes=enc2"
const FRAME_OVERHEAD_BYTES = MAX_PRIVATE_MARKER_LENGTH + PRIVATE_TEXT_OVERHEAD_BYTES

// the original size distinguishes an arbitrary legacy upload from bytes which include a frame
export type ProtectedFileReference = { objectKey: string; byteSize: number | null }
type OpenedProtectedFile = { bytes: Uint8Array; keyId: string | null; etag: string | null; contentType: string }

type UploadProtectedFileOptions = { objectKey: string; bytes: Uint8Array; contentType: string }

/**
 * Stores a file with an explicit format parameter alongside its original media type.
 */
export function uploadProtectedFile({ objectKey, bytes, contentType }: UploadProtectedFileOptions): Promise<void> {
	return uploadAttachment(objectKey, encryptPrivateBytes(bytes), toProtectedFileContentType(contentType))
}

/**
 * Retains the media type when converting or rotating the stored file.
 */
export function toProtectedFileContentType(contentType: string): string {
	return contentType.includes(ENCRYPTION_FORMAT_PARAMETER)
		? contentType
		: `${contentType}; ${ENCRYPTION_FORMAT_PARAMETER}`
}

/**
 * Returns verified or legacy bytes with their storage version, or null for a missing file.
 */
export async function openProtectedFile({
	objectKey,
	byteSize,
}: ProtectedFileReference): Promise<OpenedProtectedFile | null> {
	// bind metadata, bytes and ETag to one GET
	const storedObjectResponse = await openStoredObject(objectKey)
	if (!storedObjectResponse) {
		return null
	}
	// read the media type and version from the response that supplied the file
	const contentType = storedObjectResponse.headers.get("content-type") ?? "application/octet-stream"
	const etag = storedObjectResponse.headers.get("etag")
	const fileByteLimit =
		byteSize === null ? TOPIC_VIDEO_CAPTIONS_MAX_BYTES : Math.min(byteSize, TOPIC_ATTACHMENT_MAX_BYTES)
	const storedFileBytes = await readFileBytes(storedObjectResponse, fileByteLimit + FRAME_OVERHEAD_BYTES)

	// distinguish an original file that starts with enc2 from a framed file by its saved size
	const hasLegacyFileShape =
		byteSize === null ? storedFileBytes.subarray(0, 6).toString() === "WEBVTT" : storedFileBytes.length === byteSize
	// accept legacy bytes only when the encryption parameter is absent
	if (
		!contentType.includes(ENCRYPTION_FORMAT_PARAMETER) &&
		hasLegacyFileShape &&
		storedFileBytes.length <= fileByteLimit
	) {
		return { bytes: storedFileBytes, keyId: null, etag, contentType }
	}

	// reject a damaged header before calling the snapshot reader, which also accepts unmarked snapshots
	const keyId = readPrivateBytesKeyId(storedFileBytes)
	if (!keyId) {
		throw new Error("Invalid protected file format")
	}
	// verify the authenticated length against the original upload
	const decryptedFileBytes = decryptPrivateBytes(storedFileBytes)
	if (decryptedFileBytes.length > fileByteLimit || (byteSize !== null && decryptedFileBytes.length !== byteSize)) {
		throw new Error("Invalid protected file length")
	}
	return { bytes: decryptedFileBytes, keyId, etag, contentType }
}

/**
 * Streams an opened file without copying the whole upload again.
 */
export function protectedFileStream({ bytes }: OpenedProtectedFile): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			controller.enqueue(bytes)
			controller.close()
		},
	})
}

// check actual body size even if the endpoint omits or misreports its length
async function readFileBytes(storedObjectResponse: Response, fileByteLimit: number): Promise<Buffer> {
	if (!storedObjectResponse.body || Number(storedObjectResponse.headers.get("content-length")) > fileByteLimit) {
		await storedObjectResponse.body?.cancel()
		throw new Error("Invalid stored file size")
	}

	// ending iteration early cancels the underlying fetch
	const fileChunks: Uint8Array[] = []
	let receivedByteCount = 0
	for await (const fileChunk of storedObjectResponse.body) {
		// enforce the byte limit even on a chunked response
		receivedByteCount += fileChunk.byteLength
		if (receivedByteCount > fileByteLimit) {
			throw new Error("Stored file exceeds its size limit")
		}
		fileChunks.push(fileChunk)
	}
	return Buffer.concat(fileChunks, receivedByteCount)
}
