// the object rotation encrypts again each inspection snapshot and checkpoint under another key or under none, leaves
// one under the ring's first key and a running Inspection's checkpoint, and a second run rewrites nothing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "@carlnotes/server/privateBytes"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { rotateInspectionObjects, rotateTopicFiles } from "./encryptedObjects"
import { openProtectedFile, TOPIC_VIDEO_CAPTIONS_MAX_BYTES, toProtectedFileContentType } from "./protectedFiles"
import * as store from "./store"

// the key ring that the test preload sets, which the test replaces and the next test gets back, and the new key
const PRELOAD_ENCRYPTION_KEYS = Bun.env.ENCRYPTION_KEYS
const NEW_KEY_ENTRY = `new:${Buffer.alloc(32, 5).toString("base64")}`

// the objects' keys: two snapshots, a checkpoint, and a checkpoint of the Topic whose Inspection is running
const PLAIN_SNAPSHOT_KEY = "inspections/snapshots/7/abc/hash.tar.gz"
const NEW_KEY_SNAPSHOT_KEY = "inspections/snapshots/7/def/hash.tar.gz"
const CHECKPOINT_KEY = "inspections/checkpoints/topic-1/abc/hash.json"
const RUNNING_CHECKPOINT_KEY = "inspections/checkpoints/topic-running/abc/hash.json"

// put back the connection pool, the store, and the preload's key ring
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	Bun.env.ENCRYPTION_KEYS = PRELOAD_ENCRYPTION_KEYS
})

test("a rotation encrypts again each object under another key or none once, and leaves a running checkpoint", async () => {
	// a snapshot stored before snapshots were encrypted, and two checkpoints under the old key
	const storedObjects = new Map<string, Uint8Array>([
		[PLAIN_SNAPSHOT_KEY, toBytes("a tar of the repository")],
		[CHECKPOINT_KEY, encryptPrivateBytes(toBytes('{"step":2}'))],
		[RUNNING_CHECKPOINT_KEY, encryptPrivateBytes(toBytes('{"step":5}'))],
	])

	// then a ring that puts the new key first, and a snapshot under it
	Bun.env.ENCRYPTION_KEYS = `${NEW_KEY_ENTRY},${PRELOAD_ENCRYPTION_KEYS}`
	const newKeySnapshot = encryptPrivateBytes(toBytes("a newer tar"))
	storedObjects.set(NEW_KEY_SNAPSHOT_KEY, newKeySnapshot)
	const uploadedKeys = stubStore(storedObjects)
	stubConnectionPool(({ text }) => (text.includes('from "inspections"') ? [["topic-running"]] : []))

	// the plain snapshot and the idle checkpoint name the new key and read as they were, and the others are unchanged
	expect(await rotateInspectionObjects()).toEqual({ rotatedCount: 2, currentCount: 1, skippedCount: 1 })
	expect(uploadedKeys).toEqual([PLAIN_SNAPSHOT_KEY, CHECKPOINT_KEY])
	expect(readPrivateBytesKeyId(storedObjects.get(PLAIN_SNAPSHOT_KEY) ?? toBytes(""))).toBe("new")
	expect(toText(storedObjects.get(PLAIN_SNAPSHOT_KEY))).toBe("a tar of the repository")
	expect(toText(storedObjects.get(CHECKPOINT_KEY))).toBe('{"step":2}')
	expect(storedObjects.get(NEW_KEY_SNAPSHOT_KEY)).toBe(newKeySnapshot)
	expect(readPrivateBytesKeyId(storedObjects.get(RUNNING_CHECKPOINT_KEY) ?? toBytes(""))).toBe("test")

	// a second run writes nothing
	expect(await rotateInspectionObjects()).toEqual({ rotatedCount: 0, currentCount: 3, skippedCount: 1 })
	expect(uploadedKeys).toHaveLength(2)
})

test("a changed checkpoint is skipped when its version no longer matches", async () => {
	const storedObjects = new Map([[CHECKPOINT_KEY, toBytes("old checkpoint")]])
	stubStore(storedObjects)
	stubConnectionPool(() => [])
	spyOn(store, "replaceStoredObject").mockResolvedValue(false)
	expect(await rotateInspectionObjects()).toEqual({ rotatedCount: 0, currentCount: 0, skippedCount: 1 })
})

// a stubbed store that lists, reads, and writes the given objects, and returns the keys it wrote in order
function stubStore(storedObjects: Map<string, Uint8Array>): string[] {
	const uploadedKeys: string[] = []
	spyOn(store, "listStoredObjectKeys").mockImplementation(async (keyPrefix) =>
		[...storedObjects.keys()].filter((objectKey) => objectKey.startsWith(keyPrefix)),
	)
	spyOn(store, "openStoredObject").mockImplementation(
		async (objectKey) =>
			new Response(new Uint8Array(storedObjects.get(objectKey) ?? []), { headers: { etag: "first-version" } }),
	)
	// conditional replacement must use the version that was read
	spyOn(store, "replaceStoredObject").mockImplementation(async ({ objectKey, bytes, etag }) => {
		expect(etag).toBe("first-version")
		storedObjects.set(objectKey, bytes)
		uploadedKeys.push(objectKey)
		return true
	})
	return uploadedKeys
}

// text as bytes, and stored bytes decrypted back to text
function toBytes(text: string): Uint8Array {
	return new TextEncoder().encode(text)
}
function toText(storedBytes: Uint8Array | undefined): string {
	return new TextDecoder().decode(decryptPrivateBytes(storedBytes ?? toBytes("")))
}

test("protected files require authenticated frames even without a content type parameter", async () => {
	const markerPrefixedUploadBytes = toBytes("enc2:test:original file")
	const attachmentReference = { objectKey: "file", byteSize: markerPrefixedUploadBytes.length }
	const openStoredObjectSpy = spyOn(store, "openStoredObject")
	openStoredObjectSpy.mockResolvedValueOnce(new Response(new Uint8Array(markerPrefixedUploadBytes)))
	await expect(openProtectedFile(attachmentReference)).rejects.toThrow()
	// neither a matching upload size nor a WebVTT header proves authenticity
	openStoredObjectSpy.mockResolvedValueOnce(new Response("unframed"))
	await expect(openProtectedFile({ objectKey: "file", byteSize: 8 })).rejects.toThrow("Invalid protected file format")
	openStoredObjectSpy.mockResolvedValueOnce(new Response("WEBVTT\n"))
	await expect(openProtectedFile({ objectKey: "captions.vtt", byteSize: null })).rejects.toThrow(
		"Invalid protected file format",
	)

	// the same marker with protected metadata must authenticate
	const protectedFileHeaders = { "content-type": toProtectedFileContentType("text/plain") }
	const tamperedFileBytes = new Uint8Array(encryptPrivateBytes(markerPrefixedUploadBytes))
	tamperedFileBytes[tamperedFileBytes.length - 1] = 0xff ^ (tamperedFileBytes.at(-1) ?? 0)
	for (const invalidFileBytes of [
		markerPrefixedUploadBytes,
		tamperedFileBytes,
		toBytes("WEBVTT"),
		toBytes("enc2:missing:short"),
	]) {
		openStoredObjectSpy.mockResolvedValueOnce(
			new Response(new Uint8Array(invalidFileBytes), { headers: protectedFileHeaders }),
		)
		await expect(openProtectedFile(attachmentReference)).rejects.toThrow()
	}
	// the size bound also applies when the server supplies no length
	openStoredObjectSpy.mockResolvedValueOnce(new Response(new Uint8Array(200), { headers: protectedFileHeaders }))
	await expect(openProtectedFile(attachmentReference)).rejects.toThrow("size limit")
})

test("a protected caption cannot consume space reserved for the authentication frame", async () => {
	const oversizedCaptionBytes = new Uint8Array(TOPIC_VIDEO_CAPTIONS_MAX_BYTES + 1)
	oversizedCaptionBytes.set(toBytes("WEBVTT\n"))
	spyOn(store, "openStoredObject").mockResolvedValueOnce(
		new Response(new Uint8Array(encryptPrivateBytes(oversizedCaptionBytes))),
	)
	await expect(openProtectedFile({ objectKey: "large.vtt", byteSize: null })).rejects.toThrow(
		"Invalid protected file length",
	)
})

test("rotation checks every protected key, skips missing files and lets concurrent replacement win", async () => {
	// the persisted attempt key wins over a reconstructed render key
	const renderAttemptCaptionsKey = "version/attempt-2.vtt"
	const originalCaptionText = "WEBVTT\n\n00:00.000 --> 00:01.000\nfirst\n"
	const protectedFilesByKey = new Map([
		[renderAttemptCaptionsKey, encryptPrivateBytes(toBytes(originalCaptionText))],
		["upload", encryptPrivateBytes(toBytes("abc"))],
	])
	// keep the old key readable while replacing both files under the new one
	Bun.env.ENCRYPTION_KEYS = `${NEW_KEY_ENTRY},${PRELOAD_ENCRYPTION_KEYS}`
	stubStore(protectedFilesByKey)
	const rotationQueries = stubConnectionPool(({ text }) =>
		text.includes('from "attachments"')
			? [
					["a", "upload", 3],
					["b", "missing", 1],
				]
			: [["c", renderAttemptCaptionsKey, null]],
	)
	const openStoredObjectSpy = spyOn(store, "openStoredObject").mockImplementation(async (objectKey) => {
		const storedFileBytes = protectedFilesByKey.get(objectKey)
		return storedFileBytes
			? new Response(new Uint8Array(storedFileBytes), {
					headers: {
						etag: "first-version",
						"content-type": objectKey === renderAttemptCaptionsKey ? "text/vtt" : "text/plain",
					},
				})
			: null
	})
	// read the original attempt key on both passes
	expect(await rotateTopicFiles("captions")).toEqual({ rotatedCount: 1, currentCount: 0, skippedCount: 0 })
	expect(toText(protectedFilesByKey.get(renderAttemptCaptionsKey))).toBe(originalCaptionText)
	expect(await rotateTopicFiles("captions")).toEqual({ rotatedCount: 0, currentCount: 1, skippedCount: 0 })
	expect(rotationQueries[0]?.text).toContain("repository_visibility")
	expect(rotationQueries[0]?.text).toContain("inspection_id")
	expect(openStoredObjectSpy.mock.calls[0]?.[0]).toBe(renderAttemptCaptionsKey)
	// neither a disappeared upload nor a changed ETag can count as complete
	const replaceStoredObjectSpy = spyOn(store, "replaceStoredObject").mockResolvedValue(false)
	expect(await rotateTopicFiles("attachments")).toEqual({ rotatedCount: 0, currentCount: 0, skippedCount: 2 })
	expect(replaceStoredObjectSpy.mock.calls.at(-1)?.[0].contentType).toBe("text/plain; carlnotes=enc2")
})
