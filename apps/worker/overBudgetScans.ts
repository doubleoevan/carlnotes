import { SCHEDULED_SCAN_SPENT_BUDGET_REASON } from "@carlnotes/contracts/scanFailure"
import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray } from "drizzle-orm"

export type OverBudgetTopic = { topicId: string; ownerId: string; scheduledSlotAt: Date | null }

// Save one page of spent slots, excluding any Topic with a running Scan.
export async function saveOverBudgetScans(topics: OverBudgetTopic[], signal: AbortSignal): Promise<number> {
	if (!topics.length) {
		return 0
	}
	// Check the page immediately before writing its failures.
	signal.throwIfAborted()
	const topicIds = topics.map((topic) => topic.topicId)
	const running = await db
		.selectDistinct({ topicId: scans.topicId })
		.from(scans)
		.where(and(inArray(scans.topicId, topicIds), eq(scans.status, "running")))
	const runningTopicIds = new Set(running.map((row) => row.topicId))

	// Record the same start and finish time for each failed Scan.
	const now = new Date()
	const failures = topics
		.filter((topic) => !runningTopicIds.has(topic.topicId))
		.map((topic) => ({
			...topic,
			status: "failed" as const,
			error: SCHEDULED_SCAN_SPENT_BUDGET_REASON,
			startedAt: now,
			finishedAt: now,
		}))
	// Skip a page with only running Scans.
	if (!failures.length) {
		return 0
	}

	// Retry individually if one row prevents the page from being recorded.
	signal.throwIfAborted()
	try {
		await db.insert(scans).values(failures)
	} catch {
		// Keep all other slots when one Topic has gone away.
		for (const failure of failures) {
			signal.throwIfAborted()
			await saveFailedScan(failure)
		}
		return failures.length
	}

	// Clear each saved Topic's status in bounded groups.
	await runWithConcurrency(failures, 8, ({ topicId }) => clearStatusReads("scan", topicId))
	return failures.length
}

async function saveFailedScan(failure: typeof scans.$inferInsert & OverBudgetTopic): Promise<void> {
	// Report a failed retry against its own Topic and continue with the next one.
	const { topicId, ownerId } = failure
	try {
		await db.insert(scans).values(failure)
	} catch (error) {
		// Name only the failed Topic in the report.
		console.error(`could not save the failed scan for topic ${topicId}`, error)
		reportError(error, "scheduled-scan", { topicId, ownerId })
		return
	}
	await clearStatusReads("scan", topicId)
}
