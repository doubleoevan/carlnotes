import { db } from "@carlnotes/db"
import { pendingTopicVectors } from "@carlnotes/db/schema/vectors"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, sql } from "drizzle-orm"
import { saveTopicVectors } from "./meanVectors"

/** Save one Topic's latest mean without holding the queue row while ratings arrive. */
export async function refreshRatedTopic(topicId: string): Promise<void> {
	try {
		await db.transaction(async (transaction) => {
			// Serialize refreshes across processes. The next one can skip work this one finishes.
			await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`topic-vectors:${topicId}`},0))`)
			const topicFilter = eq(pendingTopicVectors.topicId, topicId)
			const [pending] = await transaction
				.select({ revision: pendingTopicVectors.revision })
				.from(pendingTopicVectors)
				.where(topicFilter)
			// Skip a request another worker already completed.
			if (!pending) {
				return
			}

			// Leave a newer rating queued even if it committed while the mean was being computed.
			await saveTopicVectors(topicId, transaction)
			await transaction
				.delete(pendingTopicVectors)
				.where(and(topicFilter, eq(pendingTopicVectors.revision, pending.revision)))
		})
	} catch (error) {
		// Keep the pending request for the next sweep.
		reportError(error, "database", { topicId })
	}
}

/** Recover missed and failed rating updates in small groups, oldest first. */
export async function retryPendingTopicVectors(): Promise<void> {
	const pending = await db
		.select({ topicId: pendingTopicVectors.topicId })
		.from(pendingTopicVectors)
		.orderBy(pendingTopicVectors.requestedAt, pendingTopicVectors.topicId)
		.limit(50)
	// Limit database load to one mean at a time during recovery.
	for (const { topicId } of pending) {
		await refreshRatedTopic(topicId)
	}
}
