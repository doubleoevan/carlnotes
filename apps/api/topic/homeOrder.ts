// a topic's position in the Home topics: the admin's write, the list, and its route

import { featuredOrderPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { setHomeOrder } from "@carlnotes/db/homeOrder"
import { releaseTopicPodcastEpisodeHomeOrders } from "@carlnotes/db/podcastEpisodeHomeOrder"
import { topics } from "@carlnotes/db/schema/topics"
import { clearSharedTopicFeedCaches } from "@carlnotes/db/topicFeedCaches"
import { zValidator } from "@hono/zod-validator"
import { asc, eq, isNotNull } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { purgeHomeAtEdge } from "../edgeCache"

// whether the home order was applied, and if not, which rule rejected it
export type HomeOrderResult = "ranked" | "missing" | "notPublic"

/**
 * Set a public topic's position in the Home topics. Position 0 clears it. Any other position inserts the topic
 * there and pushes whatever held it, and everything below, down one. A position past the end appends.
 * A topic that is already featured moves: it leaves its old position, and the gap closes before it is inserted into its new position.
 * A position the topic already holds changes nothing.
 */
export async function setTopicHomeOrder(
	topicId: string,
	position: number,
	shouldDeferCacheClear = false,
): Promise<HomeOrderResult> {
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

	// the topic's home podcasts and films leave the home, then the topic moves to its new position
	await db.transaction(async (transaction) => {
		await releaseTopicPodcastEpisodeHomeOrders(topicId, transaction)
		await setHomeOrder({ table: topics, id: topicId, position, transaction })
	})
	if (!shouldDeferCacheClear) {
		await clearHomeCaches()
	}
	return "ranked"
}

// the admin a home order request comes from, or the response that turns the request away
type HomeOrderAdmin = { userId: string } | { response: Response }

/**
 * Returns the admin a home order request comes from, or the response that turns it away. A signed-out visitor reads
 * as unauthorized, and anyone else as forbidden.
 */
export async function toHomeOrderAdmin(context: Context<AppEnv>): Promise<HomeOrderAdmin> {
	const userId = currentUser(context)
	if (!userId) {
		return { response: context.json({ error: "unauthorized" }, 401) }
	}

	// only an admin features a row to the home
	const isAdmin = await isAllowed(userId, "admin:setHomeOrder")
	return isAdmin ? { userId } : { response: context.json({ error: "forbidden" }, 403) }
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
		const admin = await toHomeOrderAdmin(context)
		if ("response" in admin) {
			return admin.response
		}

		// position zero clears the topic's order
		const homeOrderResult = await setTopicHomeOrder(context.req.param("id"), context.req.valid("json").position)
		if (homeOrderResult === "missing") {
			return context.json({ error: "not found" }, 404)
		}

		// the rejection names the rule, so the page shows why
		return homeOrderResult === "ranked"
			? context.json({ ok: true })
			: context.json({ error: "only a public topic can be featured on the home page" }, 409)
	},
)
