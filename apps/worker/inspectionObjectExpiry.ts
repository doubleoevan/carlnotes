// the sweep's delete of each Inspection snapshot and each finding pass checkpoint object 90 days after it was written,
// read from the object's own last modified time, with no table read or written. it runs under the sweep's job lease

import { DAY_MS } from "@carlnotes/contracts/time"
import { INSPECTION_CHECKPOINTS_KEY_PREFIX, INSPECTION_SNAPSHOTS_KEY_PREFIX } from "@carlnotes/db/inspectionObjectKeys"
import { deleteListedStoredObjects, listStoredObjects } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"

// how long a snapshot or a checkpoint object is kept after it was written
const INSPECTION_OBJECT_LIFETIME_MS = 90 * DAY_MS

/**
 * Deletes every snapshot and checkpoint object written more than 90 days before now, checking the lease's signal before
 * each prefix. A failed listing or delete is reported and passed over, and the next sweep lists that object again.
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
	for (const keyPrefix of [INSPECTION_SNAPSHOTS_KEY_PREFIX, INSPECTION_CHECKPOINTS_KEY_PREFIX]) {
		signal.throwIfAborted()
		try {
			// the objects written before the cutoff, an object with no time among them never
			const cutoffMs = now.getTime() - INSPECTION_OBJECT_LIFETIME_MS
			const expiredKeys = (await listStoredObjects(keyPrefix))
				.filter(({ lastModified }) => lastModified !== null && lastModified.getTime() < cutoffMs)
				.map(({ key }) => key)

			// the deletes, each failure reported
			const failedKeys = await deleteListedStoredObjects(expiredKeys)
			deletedCount += expiredKeys.length - failedKeys.length
			if (failedKeys.length > 0) {
				reportError(new Error(`${failedKeys.length} expired inspection objects were not deleted`), "object-storage", {
					keyPrefix,
					failedKey: failedKeys[0] ?? "",
				})
			}
		} catch (error) {
			// a failed listing is reported and the next prefix goes on
			reportError(error, "object-storage", { keyPrefix })
		}
	}
	return deletedCount
}
