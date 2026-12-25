// pending object deletion retry tests: the keys ready to retry are deleted through deleteStoredObjectBatch, a key that
// fails again after a day is reported once, a key that a save cleared keeps its object, and a run with nothing to
// retry does nothing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as monitoring from "@carlnotes/server/monitoring"
import { retryPendingObjectDeletions } from "./retryPendingObjectDeletions"

// a recorded time two days back
const TWO_DAYS_AGO = new Date(Date.now() - 2 * DAY_MS)

// put the pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the rows ready to retry, in the column order the retry selects: the key, when it was recorded, its attempts, and its report time
function stubPendingObjectDeletionRows(pendingObjectDeletionRows: unknown[][]): ReturnType<typeof stubConnectionPool> {
	return stubConnectionPool(({ text }) => (text.startsWith("select") ? pendingObjectDeletionRows : []))
}

// a key that deletes is counted, and a day-old key that fails again is reported once with its attempts and marked
test("a pending key is deleted, and a stale key that fails again is reported once", async () => {
	// two pending keys, one whose delete succeeds and one whose delete fails, the second recorded two days ago
	const sentQueries = stubPendingObjectDeletionRows([
		["a", TWO_DAYS_AGO, 0, null],
		["b", TWO_DAYS_AGO, 3, null],
	])
	spyOn(store, "deleteStoredObjectBatch").mockResolvedValue(new Set(["b"]))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "log").mockImplementation(() => {})

	// one deleted, one failed, and the failed one reported and marked
	expect(await retryPendingObjectDeletions()).toEqual({ deletedCount: 1, failedCount: 1 })
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ objectKey: "b", attemptCount: "4" })
	const reportedUpdates = sentQueries.filter((sentQuery) =>
		sentQuery.text.startsWith('update "pending_object_deletions"'),
	)
	expect(reportedUpdates).toHaveLength(1)
	expect(reportedUpdates[0]?.values).toContain("b")
})

// a key reported already, and a key younger than a day, fail quietly
test("a reported key and a young key are not reported", async () => {
	// two pending keys whose deletes fail: one reported already, one recorded just now
	stubPendingObjectDeletionRows([
		["reported", TWO_DAYS_AGO, 5, new Date()],
		["young", new Date(), 1, null],
	])
	spyOn(store, "deleteStoredObjectBatch").mockResolvedValue(new Set(["reported", "young"]))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "log").mockImplementation(() => {})

	// both fail, and neither is reported
	expect(await retryPendingObjectDeletions()).toEqual({ deletedCount: 0, failedCount: 2 })
	expect(reportErrorSpy).not.toHaveBeenCalled()
})

// a save that names a key after the batch was read clears its row, and the object it saved stays
test("a key that a save cleared after the batch was read keeps its object", async () => {
	// one key in the batch, whose row is gone by the read before its delete
	stubConnectionPool(({ text }) => (text.includes("order by") ? [["a", TWO_DAYS_AGO, 0, null]] : []))
	const deleteStoredObjectBatchSpy = spyOn(store, "deleteStoredObjectBatch")
	spyOn(console, "log").mockImplementation(() => {})

	// nothing is deleted, and nothing counts as failed
	expect(await retryPendingObjectDeletions()).toEqual({ deletedCount: 0, failedCount: 0 })
	expect(deleteStoredObjectBatchSpy).not.toHaveBeenCalled()
})

// a full batch is checked and deleted fifty keys at a time
test("a batch of keys takes one check for each chunk of fifty", async () => {
	const pendingRows = Array.from({ length: 200 }, (_, i) => [`key-${i}`, TWO_DAYS_AGO, 0, null])
	const sentQueries = stubConnectionPool(({ text, values }) => {
		if (text.startsWith("select")) {
			return text.includes("order by") ? pendingRows : values.map((objectKey) => [objectKey])
		}
		return []
	})

	// object storage deletes every key
	const deleteStoredObjectBatchSpy = spyOn(store, "deleteStoredObjectBatch").mockResolvedValue(new Set())
	spyOn(console, "log").mockImplementation(() => {})

	// every key is deleted, in four chunks with one check each
	expect(await retryPendingObjectDeletions()).toEqual({ deletedCount: 200, failedCount: 0 })
	expect(deleteStoredObjectBatchSpy.mock.calls.map(([objectKeys]) => objectKeys.length)).toEqual([50, 50, 50, 50])
	expect(sentQueries).toHaveLength(5)
})

// a run with nothing to retry sends the one select and logs nothing
test("a run with nothing to retry does nothing", async () => {
	// no pending keys, with the delete and the log watched
	const sentQueries = stubPendingObjectDeletionRows([])
	const deleteStoredObjectBatchSpy = spyOn(store, "deleteStoredObjectBatch")
	const consoleLogSpy = spyOn(console, "log").mockImplementation(() => {})

	// nothing deleted, nothing logged, one select
	expect(await retryPendingObjectDeletions()).toEqual({ deletedCount: 0, failedCount: 0 })
	expect(sentQueries).toHaveLength(1)
	expect(deleteStoredObjectBatchSpy).not.toHaveBeenCalled()
	expect(consoleLogSpy).not.toHaveBeenCalled()
})
