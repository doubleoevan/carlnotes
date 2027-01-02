import { and, eq, gt, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm"
import { type AnyPgColumn, unionAll } from "drizzle-orm/pg-core"
import { db } from "./index"
import { chatAttachments } from "./schema/chat"
import { EMBED_DIMENSIONS, findings, resources } from "./schema/scans"
import { userStorageTotals } from "./schema/storage"
import { attachments, topics } from "./schema/topics"

// Count four bytes for each float4 in an embedded Resource.
const EMBED_BYTES = EMBED_DIMENSIONS * 4
const STORAGE_BATCH_SIZE = 100

/**
 * Sums the attributed storage of each user in bytes, for the users given: distinct Resource content
 * and embeddings, attachments across their topics, and the chat attachments they kept.
 */
export function toStorageByUserQuery(userIds: string[]) {
	// limit a read to the users given
	const toUserFilter = (userColumn: AnyPgColumn): SQL => inArray(userColumn, userIds)

	// distinct (owner, resource) pairs so the same Resource in two of a user's topics counts once
	const userResources = db
		.selectDistinct({ userId: topics.ownerId, resourceId: findings.resourceId })
		.from(topics)
		.innerJoin(findings, eq(findings.topicId, topics.id))
		.where(toUserFilter(topics.ownerId))
		.as("user_resources")

	// a Resource's content bytes, plus its embedding's if it has one
	const embeddingBytes = sql`case when ${resources.embedding} is not null then ${sql.raw(String(EMBED_BYTES))} else 0 end`
	const contentBytes = db
		.select({
			userId: sql<string>`${userResources.userId}`.as("storage_user_id"),
			byteCount: sql<number>`coalesce(${resources.contentBytes}, 0) + ${embeddingBytes}`.as("byte_count"),
		})
		.from(userResources)
		.innerJoin(resources, eq(resources.id, userResources.resourceId))

	// attachments count toward the topic's owner, and a kept chat attachment toward the user who kept it
	const topicAttachmentBytes = db
		.select({
			userId: sql<string>`${topics.ownerId}`.as("storage_user_id"),
			byteCount: sql<number>`${attachments.byteSize}`.as("byte_count"),
		})
		.from(topics)
		.innerJoin(attachments, eq(attachments.topicId, topics.id))
		.where(toUserFilter(topics.ownerId))
	const chatAttachmentBytes = db
		.select({
			userId: sql<string>`${chatAttachments.userId}`.as("storage_user_id"),
			byteCount: sql<number>`${chatAttachments.byteSize}`.as("byte_count"),
		})
		.from(chatAttachments)
		.where(toUserFilter(chatAttachments.userId))

	// every byte count summed by user
	const storedBytes = unionAll(contentBytes, topicAttachmentBytes, chatAttachmentBytes).as("stored_bytes")
	return db
		.select({
			userId: storedBytes.userId,
			attributedBytes: sql<number>`sum(${storedBytes.byteCount})`.mapWith(Number).as("attributed_bytes"),
		})
		.from(storedBytes)
		.groupBy(storedBytes.userId)
		.as("user_storage")
}

/** Count changed owners once in order. A concurrent write queues another count after the lock releases. */
export async function refreshUserStorageTotals(signal?: AbortSignal): Promise<void> {
	// Avoid a transaction when no owner needs a new count.
	const [pendingOwner] = await db
		.select({ id: userStorageTotals.userId })
		.from(userStorageTotals)
		.where(eq(userStorageTotals.needsRefresh, true))
		.limit(1)
	if (!pendingOwner) {
		return
	}
	// Advance by owner ID to avoid revisiting a busy owner in this pass.
	let afterUserId: string | undefined
	for (;;) {
		signal?.throwIfAborted()
		const page = await db.transaction(async (transaction) => {
			// Lock before the count so later statements see every write that queued this batch.
			const after = afterUserId ? gt(userStorageTotals.userId, afterUserId) : undefined
			const pending = await transaction
				.select({ userId: userStorageTotals.userId })
				.from(userStorageTotals)
				.where(and(eq(userStorageTotals.needsRefresh, true), after))
				.orderBy(userStorageTotals.userId)
				.limit(STORAGE_BATCH_SIZE)
				.for("no key update")
			// Stop if another refresh already covered this batch.
			if (!pending.length) {
				return pending
			}

			// Clear a total when the last stored item is deleted.
			const userIds = pending.map((row) => row.userId)
			const amounts = await transaction.select().from(toStorageByUserQuery(userIds))
			const byUser = new Map(amounts.map((row) => [row.userId, row.attributedBytes]))
			const values = userIds.map((userId) => ({
				userId,
				attributedBytes: byUser.get(userId) ?? 0,
				needsRefresh: false,
			}))
			// Persist only owners selected and locked in this batch.
			await transaction
				.insert(userStorageTotals)
				.values(values)
				.onConflictDoUpdate({
					target: userStorageTotals.userId,
					set: { attributedBytes: sql`excluded.attributed_bytes`, needsRefresh: false },
				})
			return pending
		})
		// Stop at the last owner, leaving new changes for the next pass.
		if (page.length < STORAGE_BATCH_SIZE) {
			return
		}
		afterUserId = page.at(-1)?.userId
	}
}

/** Measure legacy inline bodies once in short transactions after schema changes commit. */
export async function backfillInlineResourceBytes(): Promise<void> {
	let afterId: string | undefined
	for (;;) {
		// Find the next batch of legacy rows in primary key order.
		const missing = and(isNull(resources.contentBytes), isNotNull(resources.content))
		const rows: { id: string }[] = await db
			.select({ id: resources.id })
			.from(resources)
			.where(and(missing, afterId ? gt(resources.id, afterId) : undefined))
			.orderBy(resources.id)
			.limit(500)
		// Stop once no inline body remains unmeasured.
		if (!rows.length) {
			return
		}
		// Recheck each row in case the crawler has replaced a body.
		const ids = rows.map((row) => row.id)
		await db
			.update(resources)
			.set({ updatedAt: sql`${resources.updatedAt}`, contentBytes: sql`octet_length(${resources.content})` })
			.where(and(missing, inArray(resources.id, ids)))
		afterId = rows.at(-1)?.id
	}
}
