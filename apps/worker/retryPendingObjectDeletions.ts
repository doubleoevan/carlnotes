// the sweep's retries of the pending object deletions

import { toChunks } from "@carlnotes/contracts/arrays"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { pendingObjectDeletions } from "@carlnotes/db/schema/storage"
import { deleteStoredObjectBatch } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"
import { asc, inArray, lte } from "drizzle-orm"

// how many pending keys one run retries, and how long a key may stay pending before it is reported once
const RETRY_BATCH_SIZE = 200
const REPORT_AFTER_MS = DAY_MS

// how many keys are checked again and then deleted at once. a small chunk keeps the check close to each delete
const OBJECT_DELETION_CHUNK_SIZE = 50

// what one run did
export type PendingObjectDeletionRetrySummary = { deletedCount: number; failedCount: number }

/**
 * Retries the pending object deletions whose try time has passed, oldest first, up to one run's batch,
 * and reports a key that has been pending for over a day once, on the retry that fails. A key that a save cleared
 * after the batch was read keeps its object.
 */
export async function retryPendingObjectDeletions(): Promise<PendingObjectDeletionRetrySummary> {
	// read the oldest batch of keys whose try time has passed
	const now = new Date()
	const pendingObjectDeletionRows = await db
		.select({
			objectKey: pendingObjectDeletions.objectKey,
			recordedAt: pendingObjectDeletions.recordedAt,
			attemptCount: pendingObjectDeletions.attemptCount,
			reportedAt: pendingObjectDeletions.reportedAt,
		})
		.from(pendingObjectDeletions)
		.where(lte(pendingObjectDeletions.nextTryAt, now))
		.orderBy(asc(pendingObjectDeletions.recordedAt))
		.limit(RETRY_BATCH_SIZE)

	// delete them in small chunks, and report the stale keys that failed again
	const pendingObjectDeletionRetrySummary = { deletedCount: 0, failedCount: 0 }
	for (const pendingObjectDeletionChunk of toChunks(pendingObjectDeletionRows, OBJECT_DELETION_CHUNK_SIZE)) {
		// a key that a save named since the read is no longer pending, and its object stays
		const pendingObjectKeys = await loadPendingObjectKeys(pendingObjectDeletionChunk.map(({ objectKey }) => objectKey))
		if (pendingObjectKeys.length === 0) {
			continue
		}

		// count the successes and the failures, and report each failed key that has been pending for over a day
		const failedObjectKeys = await deleteStoredObjectBatch(pendingObjectKeys)
		pendingObjectDeletionRetrySummary.deletedCount += pendingObjectKeys.length - failedObjectKeys.size
		pendingObjectDeletionRetrySummary.failedCount += failedObjectKeys.size
		await reportStalePendingObjectDeletions(
			pendingObjectDeletionChunk.filter(({ objectKey }) => failedObjectKeys.has(objectKey)),
			now,
		)
	}

	// log a run that had something to do
	if (pendingObjectDeletionRows.length > 0) {
		console.log(
			`pending object deletions: ${pendingObjectDeletionRetrySummary.deletedCount} deleted, ${pendingObjectDeletionRetrySummary.failedCount} failed, ${pendingObjectDeletionRows.length} tried`,
		)
	}
	return pendingObjectDeletionRetrySummary
}

// the keys among these that are still pending deletion
async function loadPendingObjectKeys(objectKeys: string[]): Promise<string[]> {
	const pendingKeyRows = await db
		.select({ objectKey: pendingObjectDeletions.objectKey })
		.from(pendingObjectDeletions)
		.where(inArray(pendingObjectDeletions.objectKey, objectKeys))
	return pendingKeyRows.map((pendingKeyRow) => pendingKeyRow.objectKey)
}

// one pending key as the retry reads it
type PendingObjectDeletionRow = Pick<
	typeof pendingObjectDeletions.$inferSelect,
	"objectKey" | "recordedAt" | "attemptCount" | "reportedAt"
>

// report each failed key pending for over a day once, and mark them reported
async function reportStalePendingObjectDeletions(
	failedObjectDeletionRows: PendingObjectDeletionRow[],
	now: Date,
): Promise<void> {
	// leave out a key that is not a day old yet, or that was reported already
	const staleObjectDeletionRows = failedObjectDeletionRows.filter(
		({ reportedAt, recordedAt }) => !reportedAt && now.getTime() - recordedAt.getTime() >= REPORT_AFTER_MS,
	)
	if (staleObjectDeletionRows.length === 0) {
		return
	}

	// report each key with its failed attempts, then mark them reported
	for (const { objectKey, attemptCount } of staleObjectDeletionRows) {
		reportError(new Error("a stored object has been pending deletion for over a day"), "object-storage", {
			objectKey,
			attemptCount: String(attemptCount + 1),
		})
	}
	const staleObjectKeys = staleObjectDeletionRows.map(({ objectKey }) => objectKey)
	await db
		.update(pendingObjectDeletions)
		.set({ reportedAt: now })
		.where(inArray(pendingObjectDeletions.objectKey, staleObjectKeys))
}
