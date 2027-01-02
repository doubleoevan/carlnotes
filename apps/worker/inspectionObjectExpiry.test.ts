// inspection object expiry tests: a snapshot and a checkpoint older than 90 days are deleted and a younger one is
// kept, with snapshot links retired first, and a failed delete or listing is reported while the sweep goes on

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { INSPECTION_CHECKPOINTS_KEY_PREFIX, INSPECTION_SNAPSHOTS_KEY_PREFIX } from "@carlnotes/db/inspectionObjectKeys"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as store from "@carlnotes/db/store"
import * as monitoring from "@carlnotes/server/monitoring"
import { deleteExpiredInspectionObjects } from "./inspectionObjectExpiry"

// the sweep's moment
const NOW = new Date("2026-12-04T03:00:00Z")

// put the pool and every spy back after each test
beforeEach(() => {
	stubRedisClient()
})
afterEach(() => {
	restoreRedisClient()
	restoreConnectionPool()
	mock.restore()
})

// a listed object written the given number of days before the sweep
function toListedObject(key: string, ageDays: number): store.ListedStoredObject {
	return { key, lastModified: new Date(NOW.getTime() - ageDays * DAY_MS) }
}

// the objects each prefix lists: an old and a young snapshot, an old checkpoint, and one with no time
const LISTED_OBJECTS: Record<string, store.ListedStoredObject[]> = {
	[INSPECTION_SNAPSHOTS_KEY_PREFIX]: [
		toListedObject(`${INSPECTION_SNAPSHOTS_KEY_PREFIX}old.json.gz`, 91),
		toListedObject(`${INSPECTION_SNAPSHOTS_KEY_PREFIX}young.json.gz`, 89),
		{ key: `${INSPECTION_SNAPSHOTS_KEY_PREFIX}untimed.json.gz`, lastModified: null },
	],
	[INSPECTION_CHECKPOINTS_KEY_PREFIX]: [toListedObject(`${INSPECTION_CHECKPOINTS_KEY_PREFIX}old.json`, 120)],
}

// an object older than 90 days is deleted, and a younger one, or one with no time, is kept with its live link
test("objects older than 90 days are deleted and younger ones are kept", async () => {
	// the two listings and deletes that all succeed
	const sentQueries = stubConnectionPool(() => [])
	spyOn(store, "listStoredObjectPage").mockImplementation(async (keyPrefix) => ({
		objects: LISTED_OBJECTS[keyPrefix] ?? [],
	}))
	const deleteSpy = spyOn(store, "deleteListedStoredObjects").mockResolvedValue([])
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// Remove the old snapshot link before deleting its object and checkpoint.
	expect(await deleteExpiredInspectionObjects({ now: NOW, signal: new AbortController().signal })).toBe(2)
	expect(deleteSpy.mock.calls.map(([objectKeys]) => objectKeys)).toEqual([
		[`${INSPECTION_SNAPSHOTS_KEY_PREFIX}old.json.gz`],
		[`${INSPECTION_CHECKPOINTS_KEY_PREFIX}old.json`],
	])
	// Lock a bounded set of links for both expiry and snapshot deletion.
	expect(sentQueries).toHaveLength(4)
	expect(sentQueries[0]?.text).toContain('"ended_offers"')
	for (const query of [sentQueries[1], sentQueries[3]]) {
		expect(query?.text).toContain('delete from "inspection_file_note_sources"')
		expect(query?.text).toContain("for update")
		expect(query?.values.at(-1)).toBe(1000)
	}
	// Check the independent orphan sweep and the exact expired key.
	expect(sentQueries[2]?.text).toContain('from "inspection_file_notes"')
	expect(sentQueries[2]?.values.at(-1)).toBe(1000)
	expect(sentQueries.at(-1)?.values[0]).toContain(
		Bun.SHA256.hash(`${INSPECTION_SNAPSHOTS_KEY_PREFIX}old.json.gz`, "hex"),
	)
	expect(reportErrorSpy).not.toHaveBeenCalled()
})

// a failed delete is reported with its key, and a failed listing is reported while the next prefix goes on
test("a failed delete and a failed listing are reported and the sweep goes on", async () => {
	// the snapshot listing throws, and the checkpoint delete fails
	stubConnectionPool(() => [])
	spyOn(store, "listStoredObjectPage").mockImplementation(async (keyPrefix) => {
		if (keyPrefix === INSPECTION_SNAPSHOTS_KEY_PREFIX) {
			throw new Error("listing failed")
		}
		return { objects: LISTED_OBJECTS[keyPrefix] ?? [] }
	})

	// every delete fails and returns its keys as failed
	spyOn(store, "deleteListedStoredObjects").mockImplementation(async (objectKeys) => objectKeys)
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// nothing is deleted, and both failures are reported by prefix
	expect(await deleteExpiredInspectionObjects({ now: NOW, signal: new AbortController().signal })).toBe(0)
	expect(reportErrorSpy.mock.calls.map(([, , details]) => details)).toEqual([
		{ keyPrefix: INSPECTION_SNAPSHOTS_KEY_PREFIX },
		{ keyPrefix: INSPECTION_CHECKPOINTS_KEY_PREFIX, failedKey: `${INSPECTION_CHECKPOINTS_KEY_PREFIX}old.json` },
	])
})

// a lost lease stops the sweep before any listing
test("an aborted signal lists nothing", async () => {
	// a signal aborted before the sweep starts
	const listSpy = spyOn(store, "listStoredObjectPage").mockResolvedValue({ objects: [] })
	const abortController = new AbortController()
	abortController.abort()

	// the sweep throws and lists nothing
	await expect(deleteExpiredInspectionObjects({ now: NOW, signal: abortController.signal })).rejects.toThrow()
	expect(listSpy).not.toHaveBeenCalled()
})
