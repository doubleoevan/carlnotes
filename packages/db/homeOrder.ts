// a row's position among the rows featured on the home, a topic in the Home topics, a podcast episode among the home
// podcast episodes, a film among the home films, or a Topic Post among the home Topic Posts: the write that inserts
// it at a position and the release that closes the gap it leaves, for one row and for every row of a topic

import { HOME_FEATURED_LIMIT } from "@carlnotes/contracts/topicPayloads"
import { and, inArray, isNotNull } from "drizzle-orm"
import {
	type FeaturedOrderTable,
	releaseFeaturedOrder,
	releaseFeaturedOrders,
	setFeaturedOrders,
	type TopicFeaturedOrderTable,
} from "./featuredOrder"
import type { DbHandle, DbTransaction } from "./index"

/**
 * Sets a row's position among its table's rows featured on the home, inside the caller's transaction. Position 0 clears
 * it. Any other position inserts the row there and pushes whatever held it, and everything below, down one. A
 * position past the end appends. Return false if the section has no room for a new item.
 */
export async function setHomeOrder({
	table,
	id,
	position,
	transaction,
}: {
	table: FeaturedOrderTable
	id: string
	position: number
	transaction: DbTransaction
}): Promise<boolean> {
	const applied = await setFeaturedOrders({
		featuredOrder: { table, columnKey: "homeOrder" },
		moves: [{ id, position }],
		limit: HOME_FEATURED_LIMIT,
		transaction,
	})
	return applied === 1
}

/**
 * Clears a row's home order and closes the gap it leaves by moving everything below it up one. Returns whether the
 * row had one.
 */
export function releaseHomeOrder({
	table,
	id,
	handle,
}: {
	table: FeaturedOrderTable
	id: string
	handle: DbHandle
}): Promise<boolean> {
	return releaseFeaturedOrder({ featuredOrder: { table, columnKey: "homeOrder" }, id, handle })
}

/**
 * Clears the home order of every podcast episode or every Topic Post of a topic, and closes the gaps they leave.
 * Returns whether any had one.
 */
export async function releaseTopicHomeOrders({
	table,
	topicIds,
	handle,
}: {
	table: TopicFeaturedOrderTable
	topicIds: string[]
	handle: DbHandle
}): Promise<boolean> {
	const homeOrderRows = await handle
		.select({ id: table.id })
		.from(table)
		.where(and(inArray(table.topicId, topicIds), isNotNull(table.homeOrder)))
	return releaseHomeOrders({ table, ids: homeOrderRows.map(({ id }) => id), handle })
}

/**
 * Clears the home order of many featured rows and closes the gaps they leave. Returns whether there were any.
 */
export async function releaseHomeOrders({
	table,
	ids,
	handle,
}: {
	table: FeaturedOrderTable
	ids: string[]
	handle: DbHandle
}): Promise<boolean> {
	await releaseFeaturedOrders({ featuredOrder: { table, columnKey: "homeOrder" }, ids, handle })
	return ids.length > 0
}
