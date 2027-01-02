import { db } from "@carlnotes/db"
import { deleteLeftoverNoteLinks } from "@carlnotes/db/copyFileNotes"
import { retireFileNotes, sweepUnlinkedFileNotes } from "@carlnotes/db/inspectionFileNotes"
// the sweep's delete of each Inspection snapshot and each finding pass checkpoint object 90 days after it was written,
// read from the object's own last modified time, with linked file evidence removed first. it runs under the sweep's job lease

import { DAY_MS } from "@carlnotes/contracts/time"
import { INSPECTION_CHECKPOINTS_KEY_PREFIX, INSPECTION_SNAPSHOTS_KEY_PREFIX } from "@carlnotes/db/inspectionObjectKeys"
import { readRedisJson, runWithRedis } from "@carlnotes/db/redis"
import { deleteListedStoredObjects, listStoredObjectPage } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"

// how long a snapshot or a checkpoint object is kept after it was written
const INSPECTION_OBJECT_LIFETIME_MS = 90 * DAY_MS

// Keep advancing both prefixes on a single worker even during a Redis outage.
const localCursorByPrefix = new Map<string, string>()

/**
 * Checks one page per prefix for objects written more than 90 days before now, checking the lease's signal before
 * each prefix. A failed listing or delete is reported and passed over, and a later pass retries the object.
 * Returns how many objects were deleted.
 */
export async function deleteExpiredInspectionObjects({
	now,
	signal,
}: {
	now: Date
	signal: AbortSignal
}): Promise<number> {
	let deletedCount = 0
	// delete the note links that an ended Transfer Offer left, and then the file notes without a link
	await deleteLeftoverNoteLinks(now).catch((error) => reportError(error, "object-storage"))
	signal.throwIfAborted()
	await retireFileNotes(db, { now }).catch((error) => reportError(error, "object-storage"))
	await sweepUnlinkedNotes().catch((error) => reportError(error, "object-storage"))
	for (const keyPrefix of [INSPECTION_SNAPSHOTS_KEY_PREFIX, INSPECTION_CHECKPOINTS_KEY_PREFIX]) {
		signal.throwIfAborted()
		try {
			// the objects written before the cutoff, an object with no time among them never
			const cutoffMs = now.getTime() - INSPECTION_OBJECT_LIFETIME_MS
			const key = `inspection-expiry:${keyPrefix}`
			const cursor = (await readRedisJson<string>(key)) ?? localCursorByPrefix.get(keyPrefix)
			const page = await listStoredObjectPage(keyPrefix, cursor || undefined)
			signal.throwIfAborted()
			const expiredKeys = page.objects
				.filter(({ lastModified }) => lastModified !== null && lastModified.getTime() < cutoffMs)
				.map(({ key }) => key)

			// the deletes, each failure reported
			const failedKeys = await expireObjects(keyPrefix, expiredKeys)
			deletedCount += expiredKeys.length - failedKeys.length
			// Finish the pass even if a delete failed. The next pass retries those keys.
			signal.throwIfAborted()
			localCursorByPrefix.set(keyPrefix, page.nextKey ?? "")
			const saved = await runWithRedis("save inspection expiry cursor", (client) =>
				client.set(key, JSON.stringify(page.nextKey ?? ""), "PX", 7 * DAY_MS),
			)
			if (!saved && (page.nextKey || cursor)) {
				reportError(new Error("Could not save inspection cleanup progress"), "object-storage", { keyPrefix })
			}
			if (failedKeys.length > 0) {
				reportError(new Error(`${failedKeys.length} expired inspection objects were not deleted`), "object-storage", {
					keyPrefix,
					failedKey: failedKeys[0] ?? "",
				})
			}
		} catch (error) {
			signal.throwIfAborted()
			// a failed listing is reported and the next prefix goes on
			reportError(error, "object-storage", { keyPrefix })
		}
	}
	return deletedCount
}

// Persist one page of progress per sweep, with the same local fallback as snapshot listings.
async function sweepUnlinkedNotes(): Promise<void> {
	const cursorKey = "inspection-expiry:unlinked-notes"
	const noteCursor = (await readRedisJson<string>(cursorKey)) ?? localCursorByPrefix.get(cursorKey) ?? ""
	const nextNoteCursor = await sweepUnlinkedFileNotes(noteCursor)
	localCursorByPrefix.set(cursorKey, nextNoteCursor)
	await runWithRedis("save file note cleanup cursor", (client) =>
		client.set(cursorKey, JSON.stringify(nextNoteCursor), "PX", 7 * DAY_MS),
	)
}

async function expireObjects(prefix: string, keys: string[]): Promise<string[]> {
	if (keys.length && prefix === INSPECTION_SNAPSHOTS_KEY_PREFIX) {
		await retireFileNotes(db, { keys })
	}
	return deleteListedStoredObjects(keys)
}
