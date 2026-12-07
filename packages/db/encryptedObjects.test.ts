// the object rotation encrypts again each inspection snapshot and checkpoint under another key or under none, leaves
// one under the ring's first key and a running Inspection's checkpoint, and a second run rewrites nothing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "@carlnotes/server/privateBytes"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { rotateInspectionObjects } from "./encryptedObjects"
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
	expect(await rotateInspectionObjects()).toEqual({ rotatedCount: 2, skippedCount: 1 })
	expect(uploadedKeys).toEqual([PLAIN_SNAPSHOT_KEY, CHECKPOINT_KEY])
	expect(readPrivateBytesKeyId(storedObjects.get(PLAIN_SNAPSHOT_KEY) ?? toBytes(""))).toBe("new")
	expect(toText(storedObjects.get(PLAIN_SNAPSHOT_KEY))).toBe("a tar of the repository")
	expect(toText(storedObjects.get(CHECKPOINT_KEY))).toBe('{"step":2}')
	expect(storedObjects.get(NEW_KEY_SNAPSHOT_KEY)).toBe(newKeySnapshot)
	expect(readPrivateBytesKeyId(storedObjects.get(RUNNING_CHECKPOINT_KEY) ?? toBytes(""))).toBe("test")

	// a second run writes nothing
	expect(await rotateInspectionObjects()).toEqual({ rotatedCount: 0, skippedCount: 1 })
	expect(uploadedKeys).toHaveLength(2)
})

test("a changed checkpoint is skipped when its version no longer matches", async () => {
	const storedObjects = new Map([[CHECKPOINT_KEY, toBytes("old checkpoint")]])
	stubStore(storedObjects)
	stubConnectionPool(() => [])
	spyOn(store, "replaceStoredObject").mockResolvedValue(false)
	expect(await rotateInspectionObjects()).toEqual({ rotatedCount: 0, skippedCount: 1 })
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
	spyOn(store, "replaceStoredObject").mockImplementation(async (objectKey, bytes, etag) => {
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
