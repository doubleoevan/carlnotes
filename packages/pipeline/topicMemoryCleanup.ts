// retires unprotected facts by Scan recency
import { TOPIC_MEMORY_ACTIVE_LIMIT } from "@carlnotes/contracts/topicMemories"
import { type DbTransaction, db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { topicMemories, topicMemoryFeedback } from "@carlnotes/db/schema/topicMemories"
import { topicMemoryCorrection, topicMemoryIsSaved } from "@carlnotes/db/topicMemories"
import { and, count, eq, gte, inArray, type SQL, sql } from "drizzle-orm"
import { toEvictedTopicMemoryIds } from "./topicMemoryCleanupRules"

// the active topic memories that count toward a Topic's limit. a claim queued for review does not
function toReadyTopicMemories(topicId: string): SQL | undefined {
	return and(
		eq(topicMemories.topicId, topicId),
		eq(topicMemories.status, "active"),
		eq(topicMemories.isAtomic, true),
		eq(topicMemories.needsReview, false),
	)
}

/**
 * Returns whether saved topic memories and corrections alone fill the Topic's limit. A new topic memory would then be
 * retired in the transaction that adds it.
 */
export async function isTopicMemoryLimitFilledBySaved(topicId: string): Promise<boolean> {
	const [protectedMemories] = await db
		.select({ count: count() })
		.from(topicMemories)
		.where(and(toReadyTopicMemories(topicId), sql`(${topicMemoryIsSaved} or ${topicMemoryCorrection} is not null)`))
	return (protectedMemories?.count ?? 0) >= TOPIC_MEMORY_ACTIVE_LIMIT
}

/**
 * Limits ready active topic memories, preserving queued claims, saved topic memories and corrections.
 */
export async function limitActiveTopicMemories(transaction: DbTransaction, topicId: string, now: Date): Promise<void> {
	// most Scans are below the limit and do not need a read of their Scan history
	const active = toReadyTopicMemories(topicId)
	const [total] = await transaction.select({ count: count() }).from(topicMemories).where(active)
	if ((total?.count ?? 0) <= TOPIC_MEMORY_ACTIVE_LIMIT) {
		return
	}

	// Count older protected memories toward the limit without ranking their entire Scan history.
	const successful = and(eq(scans.topicId, topicId), eq(scans.status, "succeeded"))
	// Fetch each memory's successful Scan by ID once, including saved and corrected memories.
	const lastSeen = transaction
		.select({ startedAt: scans.startedAt, topicId: scans.topicId, status: scans.status })
		.from(scans)
		.where(eq(scans.id, topicMemories.lastSeenScanId))
		.limit(1)
		.as("last_seen")
	// Reuse protection flags in the cutoff and retirement reads.
	const ready = transaction.$with("ready").as(
		transaction
			.select({
				id: topicMemories.id,
				lastSeenScanId: topicMemories.lastSeenScanId,
				startedAt: lastSeen.startedAt,
				importance: topicMemories.importance,
				isSavedTopicMemory: topicMemoryIsSaved.as("saved"),
				hasCorrection: sql<boolean>`${topicMemoryCorrection} is not null`.as("corrected"),
			})
			.from(topicMemories)
			.innerJoinLateral(lastSeen, and(eq(lastSeen.topicId, topicId), eq(lastSeen.status, "succeeded")))
			.where(active),
	)
	const oldestUnprotected = transaction
		.select({ start: sql`min(${ready.startedAt})` })
		.from(ready)
		.where(sql`not ${ready.isSavedTopicMemory} and not ${ready.hasCorrection}`)

	// Rank only Scans that could affect an unprotected memory's age.
	const successfulScans = transaction
		.select({
			id: scans.id,
			scansSinceLastSeen:
				sql<number>`(row_number() over (order by ${scans.startedAt} desc, ${scans.id} desc) - 1)::int`.as("age"),
		})
		.from(scans)
		.where(and(successful, gte(scans.startedAt, oldestUnprotected)))

	// Materialize the rank once even with a nested-loop plan for a small Topic.
	const rows = await transaction
		.with(ready)
		.select({
			id: ready.id,
			importance: ready.importance,
			isSavedTopicMemory: ready.isSavedTopicMemory,
			hasCorrection: ready.hasCorrection,
			scansSinceLastSeen: sql<number>`coalesce(ages.age,0)`.mapWith(Number),
		})
		.from(ready)
		.leftJoin(
			sql`(with successful_scans as materialized (${successfulScans}) select * from successful_scans) as ages`,
			eq(sql`ages.id`, ready.lastSeenScanId),
		)

	// retire the weakest unprotected topic memories in one write
	const evictedIds = toEvictedTopicMemoryIds(rows)
	if (evictedIds.length > 0) {
		await transaction
			.update(topicMemories)
			.set({ status: "outdated", replacedById: null, updatedAt: now })
			.where(inArray(topicMemories.id, evictedIds))
	}
}

export async function copyTopicMemoryFeedback(
	transaction: DbTransaction,
	{ targetId, sourceIds, userIds }: { targetId: string; sourceIds: string[]; userIds?: string[] },
): Promise<void> {
	const source = and(
		inArray(topicMemoryFeedback.topicMemoryId, sourceIds),
		userIds ? inArray(topicMemoryFeedback.userId, userIds) : undefined,
	)
	await transaction.execute(sql`
		insert into ${topicMemoryFeedback} (topic_memory_id, user_id, rating, note, created_at, updated_at)
		select distinct on (user_id) ${targetId}, user_id, rating, note, created_at, updated_at
		from ${topicMemoryFeedback} where ${source}
		order by user_id, updated_at desc, topic_memory_id

		on conflict (topic_memory_id, user_id) do nothing
	`)
}
