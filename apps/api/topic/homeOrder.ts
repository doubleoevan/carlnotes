// a topic's position in the Home topics: the admin's write, the list, and its route

import { featuredOrderPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { setHomeOrder } from "@carlnotes/db/homeOrder"
import { releaseTopicPodcastEpisodeHomeOrders } from "@carlnotes/db/podcastEpisodeHomeOrder"
import { topics } from "@carlnotes/db/schema/topics"
import { clearSharedTopicFeedCaches } from "@carlnotes/db/topicFeedCaches"
import { zValidator } from "@hono/zod-validator"
import { asc, eq, isNotNull } from "drizzle-orm"
import { Hono } from "hono"
import { toAllowedUserId } from "../authorization"
import type { AppEnv } from "../currentUser"
import { purgeHomeAtEdge } from "../edgeCache"

// whether the home order was applied, and if not, which rule rejected it
export const HOME_SECTION_FULL = { error: "This Home section is full. Remove a featured item first." }
export type HomeOrderResult = "ranked" | "missing" | "notPublic" | "full"

// the topic, the position an admin chose, and whether the caller clears the home's caches itself
type SetTopicHomeOrderOptions = { topicId: string; position: number; shouldDeferCacheClear?: boolean }

/**
 * Set a public topic's position in the Home topics. Position 0 clears it. Any other position inserts the topic
 * there and pushes whatever held it, and everything below, down one. A position past the end appends.
 * A topic that is already featured moves: it leaves its old position, and the gap closes before it is inserted into its new position.
 * A position the topic already holds changes nothing.
 */
async function setTopicHomeOrder({
	topicId,
	position,
	shouldDeferCacheClear = false,
}: SetTopicHomeOrderOptions): Promise<HomeOrderResult> {
	// the topic's visibility and the position it holds
	const [topic] = await db
		.select({ visibility: topics.visibility, homeOrder: topics.homeOrder })
		.from(topics)
		.where(eq(topics.id, topicId))

	// only a public topic can be featured on the home page. the Home topics is visible to a signed-out visitor
	if (!topic) {
		return "missing"
	}
	if (topic.visibility !== "public") {
		return "notPublic"
	}

	// a topic already at the position keeps its order, and its home podcasts and films keep theirs
	if ((topic.homeOrder ?? 0) === position) {
		return "ranked"
	}

	// Leave the topic's media in place if the Home section is full.
	const applied = await db.transaction(async (transaction) => {
		const moved = await setHomeOrder({ table: topics, id: topicId, position, transaction })
		if (moved) {
			await releaseTopicPodcastEpisodeHomeOrders([topicId], transaction)
		}
		return moved
	})
	// Avoid invalidating the home for a rejected change.
	if (!applied) {
		return "full"
	}

	// clear the home's caches now, unless a batch of home orders clears them once at its end
	if (!shouldDeferCacheClear) {
		await clearHomeCaches()
	}
	return "ranked"
}

// the featured row's table and id, the position an admin chose, whether the row may be featured, and whether the
// caller clears the home's caches itself
type WriteHomeOrderOptions = {
	homeOrderTable: Parameters<typeof setHomeOrder>[0]["table"]
	homeOrderRowId: string
	position: number
	isFeaturable: boolean
	shouldDeferCacheClear?: boolean
}

/**
 * Writes a podcast episode's, a film's, or a Topic Post's home order. Position 0 always clears it, and any other
 * position needs a row that may be featured.
 */
export async function writeHomeOrder({
	homeOrderTable,
	homeOrderRowId,
	position,
	isFeaturable,
	shouldDeferCacheClear = false,
}: WriteHomeOrderOptions): Promise<HomeOrderResult> {
	// a row that may not be featured takes no position, while position 0 clears any row
	if (position !== 0 && !isFeaturable) {
		return "notPublic"
	}

	// the row leaves its old position and takes the new one
	const applied = await db.transaction((homeOrderTransaction) =>
		setHomeOrder({
			table: homeOrderTable,
			id: homeOrderRowId,
			position,
			transaction: homeOrderTransaction,
		}),
	)
	// Avoid invalidating the home for a rejected change.
	if (!applied) {
		return "full"
	}

	// clear the home's caches now, unless a batch of home orders clears them once at its end
	if (!shouldDeferCacheClear) {
		await clearHomeCaches()
	}
	return "ranked"
}

/**
 * Deletes the shared topic section ids, the home's card ids, the visitors' feeds, and the visitors' home, and purges
 * the home at the edge.
 */
export async function clearHomeCaches(): Promise<void> {
	await clearSharedTopicFeedCaches()
	await purgeHomeAtEdge()
}

/**
 * The home topics in their home order
 */
export async function loadHomeTopics(): Promise<{ id: string; name: string; homeOrder: number }[]> {
	const homeOrderRows = await db
		.select({ id: topics.id, name: topics.name, homeOrder: topics.homeOrder })
		.from(topics)
		.where(isNotNull(topics.homeOrder))
		.orderBy(asc(topics.homeOrder))

	// the column is nullable, and the filter above is what rules the nulls out
	return homeOrderRows.map((homeOrderRow) => ({
		id: homeOrderRow.id,
		name: homeOrderRow.name,
		homeOrder: homeOrderRow.homeOrder ?? 0,
	}))
}

// the Home topics order route, admin only
export const homeOrderRoute = new Hono<AppEnv>().patch(
	"/topics/:id/home-order",
	zValidator("json", featuredOrderPayload),
	async (context) => {
		// reject a signed-out visitor, and anyone but an admin
		const adminUserId = await toAllowedUserId(context, "admin:setHomeOrder")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// position zero clears the topic's order
		const homeOrderResult = await setTopicHomeOrder({
			topicId: context.req.param("id"),
			position: context.req.valid("json").position,
		})
		// Report the section limit separately from visibility restrictions.
		if (homeOrderResult === "full") {
			return context.json(HOME_SECTION_FULL, 409)
		}
		// Distinguish missing rows from ineligible rows.
		if (homeOrderResult === "missing") {
			return context.json({ error: "not found" }, 404)
		}

		// the rejection names the rule, so the page shows why
		return homeOrderResult === "ranked"
			? context.json({ ok: true })
			: context.json({ error: "only a public topic can be featured on the home page" }, 409)
	},
)
