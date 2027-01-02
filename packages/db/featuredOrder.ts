// a row's position among the featured rows that share one order: the topics, the podcast episodes, the films, or the
// Topic Posts featured on the home, or the ones a person featured on their profile. the write that inserts a row at a
// position and the release that closes the gap it leaves, for one row and for many at once

import { and, asc, eq, getTableName, inArray, isNotNull, ne, notInArray, type SQL, sql } from "drizzle-orm"
import type { DbHandle, DbTransaction } from "./index"
import type { podcastEpisodes, topicVideos } from "./schema/podcast"
import type { topicPosts } from "./schema/topicPosts"
import type { topics } from "./schema/topics"

// the tables with featured orders. each has an id, a nullable whole-number home order, and a nullable profile order
export type FeaturedOrderTable = typeof topics | typeof podcastEpisodes | typeof topicVideos | typeof topicPosts

// the tables whose featured rows belong to a topic
export type TopicFeaturedOrderTable = typeof podcastEpisodes | typeof topicPosts

// the column that holds a featured order
type FeaturedOrderColumnKey = "homeOrder" | "profileOrder"

// one featured order: its table, the column that holds it, and the filter for the rows that share it. no filter is
// every row of the table. a filter that covers several people's orders names the id of the person each row belongs to
export type FeaturedOrder = {
	table: FeaturedOrderTable
	columnKey: FeaturedOrderColumnKey
	scopeFilter?: SQL
	ownerIdSql?: SQL
}

// the position a row is moved to, where zero clears it
export type FeaturedOrderMove = { id: string; position: number }

/**
 * Applies moves to a featured order one after another, inside the caller's transaction. Position 0 clears a row. Any
 * other position inserts the row there and pushes whatever held it, and everything below, down one, and a position past
 * the end appends. Reads the order once and writes every changed row in one update. Returns how many of the moves
 * applied: a move that would feature another row on an order at its limit stops there.
 */
export async function setFeaturedOrders({
	featuredOrder,
	moves,
	onMove,
	limit,
	ownerId,
	transaction,
}: {
	featuredOrder: FeaturedOrder
	moves: FeaturedOrderMove[]
	onMove?: (id: string) => void
	limit: number
	ownerId?: string
	transaction: DbTransaction
}): Promise<number> {
	// Serialize even an empty order. Read a fresh snapshot after the previous editor commits.
	const { table, columnKey } = featuredOrder
	const orderColumn = table[columnKey]
	const orderKey = `featured:${getTableName(table)}:${columnKey}:${ownerId ?? ""}`
	await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${orderKey},0))`)

	// Detect orders created before the cap with one lookahead.
	const lockedRows = await transaction
		.select({ id: table.id, position: orderColumn })
		.from(table)
		.where(toFeaturedFilter(featuredOrder))
		.orderBy(asc(orderColumn), asc(table.id))
		.limit(limit + 1)
		.for("no key update")
	const featuredRows = lockedRows.slice(0, limit)

	// the order after the moves, with each row's old and new position
	const { orderedIds, appliedMoveCount } = toMovedOrder({
		featuredIds: featuredRows.map(({ id }) => id),
		moves,
		limit,
		onMove,
	})
	// Trim a legacy order once, on its first accepted edit. Leave every item published.
	if (lockedRows.length > limit && appliedMoveCount > 0) {
		const keptIds = featuredRows.map((row) => row.id)
		await transaction
			.update(table)
			.set(toOrderValues(columnKey, null))
			.where(and(toFeaturedFilter(featuredOrder), notInArray(table.id, keptIds)))
	}

	// Compare the retained positions with the requested order.
	const previousPositionById = new Map(featuredRows.map(({ id, position }) => [id, position]))
	const positionById = new Map(orderedIds.map((id, i) => [id, i + 1]))

	// every row whose position changed, with null for one that left the order
	const changedRows = [...new Set([...orderedIds, ...previousPositionById.keys()])]
		.map((id) => ({ id, position: positionById.get(id) ?? null }))
		.filter(({ id, position }) => position !== (previousPositionById.get(id) ?? null))
	if (changedRows.length === 0) {
		return appliedMoveCount
	}

	// one update writes them all
	const changedRowValues = changedRows.map(({ id, position }) => sql`(${id}::text,${position}::integer)`)
	await transaction
		.update(table)
		.set(toOrderValues(columnKey, sql`moved.position`))
		.from(sql`(values ${sql.join(changedRowValues, sql`,`)}) as moved(id,position)`)
		.where(eq(table.id, sql`moved.id`))
	return appliedMoveCount
}

/**
 * Returns the ids of a featured order after its moves, and how many of the moves applied before one passed the limit.
 */
export function toMovedOrder({
	featuredIds,
	moves,
	onMove,
	limit,
}: {
	featuredIds: string[]
	moves: FeaturedOrderMove[]
	onMove?: (id: string) => void
	limit: number
}): { orderedIds: string[]; appliedMoveCount: number } {
	const orderedIds = [...featuredIds]
	for (const [appliedMoveCount, { id, position }] of moves.entries()) {
		// a new featured item on a full order stops the moves. a featured row still moves, and a clear still clears
		const previousIndex = orderedIds.indexOf(id)
		if (position > 0 && previousIndex === -1 && orderedIds.length >= limit) {
			return { orderedIds, appliedMoveCount }
		}

		// take a featured row out of its position
		if (previousIndex !== -1) {
			orderedIds.splice(previousIndex, 1)
		}

		// Compare with the actual destination after removing the row and clamping an append.
		const nextIndex = position === 0 ? -1 : Math.min(position - 1, orderedIds.length)
		if (previousIndex !== nextIndex) {
			onMove?.(id)
		}

		// insert the row at its new position, or at the end if the position is past it. position 0 leaves it out
		if (position > 0) {
			orderedIds.splice(position - 1, 0, id)
		}
	}
	return { orderedIds, appliedMoveCount: moves.length }
}

/**
 * Clears a row's position in a featured order and closes the gap it leaves by moving everything below it up one.
 * Returns whether the row had one.
 */
export async function releaseFeaturedOrder({
	featuredOrder,
	id,
	handle,
}: {
	featuredOrder: FeaturedOrder
	id: string
	handle: DbHandle
}): Promise<boolean> {
	// a row with no order has nothing to release and nothing below it to move
	const { table, columnKey } = featuredOrder
	const orderColumn = table[columnKey]
	const [orderRow] = await handle.select({ order: orderColumn }).from(table).where(eq(table.id, id))
	if (orderRow?.order == null) {
		return false
	}

	// clear the row's order, then number the rows left from one
	await releaseFeaturedOrders({ featuredOrder, ids: [id], handle })
	return true
}

/**
 * Clears the positions of many rows in two updates, however many there are: the rows leave their order, then the rows
 * left in each person's order take the positions from one without a gap.
 */
export async function releaseFeaturedOrders({
	featuredOrder,
	ids,
	handle,
}: {
	featuredOrder: FeaturedOrder
	ids: string[]
	handle: DbHandle
}): Promise<void> {
	if (ids.length === 0) {
		return
	}

	// clear every row's order
	const { table, columnKey } = featuredOrder
	await handle.update(table).set(toOrderValues(columnKey, null)).where(inArray(table.id, ids))
	await renumberFeaturedOrders(featuredOrder, handle)
}

/** Close gaps within each owner's remaining featured rows. */
export async function renumberFeaturedOrders(featuredOrder: FeaturedOrder, handle: DbHandle) {
	const { table, columnKey, ownerIdSql } = featuredOrder
	const orderColumn = table[columnKey]

	// the position each row left takes, counted within its owner's order if the filter covers several owners
	const ownerPartitionSql = ownerIdSql ? sql`partition by ${ownerIdSql}` : sql``
	const numberedRows = handle
		.select({
			id: table.id,
			position: sql<number>`row_number() over (${ownerPartitionSql} order by ${orderColumn}, ${table.id})::integer`.as(
				"position",
			),
		})
		.from(table)
		.where(toFeaturedFilter(featuredOrder))
		.as("numbered_rows")

	// write the rows whose position changed
	await handle
		.update(table)
		.set(toOrderValues(columnKey, sql`${numberedRows.position}`))
		.from(numberedRows)
		.where(and(eq(table.id, numberedRows.id), ne(orderColumn, numberedRows.position)))
}

// the filter for the rows that hold a position in the order
function toFeaturedFilter({ table, columnKey, scopeFilter }: FeaturedOrder): SQL | undefined {
	return and(isNotNull(table[columnKey]), scopeFilter)
}

// the column value that an update sets, under the order's own column
function toOrderValues(
	columnKey: FeaturedOrderColumnKey,
	order: number | SQL | null,
): { homeOrder: number | SQL | null } | { profileOrder: number | SQL | null } {
	return columnKey === "homeOrder" ? { homeOrder: order } : { profileOrder: order }
}
