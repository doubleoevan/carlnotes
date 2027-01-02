// a topic's, a podcast episode's, and a film's position among the rows their topic's owner featured on their profile,
// and a Topic Post's among the ones its author featured on theirs: the writes and their routes

import { profileRankChoicesQuery } from "@carlnotes/contracts/profilePage"
import { type FeaturedOrderBatch, featuredOrderBatch, featuredOrderPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { isNotExplainerTopicPost } from "@carlnotes/db/contentFilters"
import { setProfileOrders } from "@carlnotes/db/profileOrder"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns } from "@carlnotes/db/topicPermissions"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, eq, inArray } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { type GatedTopic, isAllowed } from "./authorization"
import { type AppEnv, currentUser, toAnalyticsProperties } from "./currentUser"
import { clearProfilePage } from "./edgeCache"
import { loadProfileRankChoicesPage } from "./profileCards"

// why a move is rejected. missing: the user has no such row. notPublic: the topic is not public, the podcast episode or
// Topic Post is not published, or the film is not ready. full: the section's featured rows are at their limit
type ProfileOrderRejection = "missing" | "notPublic" | "full"

// a row the user may move: the id a request names it by, its own id, and whether it may be featured
type ProfileOrderRow = { requestedId: string; rowId: string; isFeaturable: boolean }

// the topics a request names that the user owns
async function loadOwnTopicRows(userId: string, topicIds: string[]): Promise<ProfileOrderRow[]> {
	const topicRows = await db.select({ topic: gatedTopicColumns }).from(topics).where(inArray(topics.id, topicIds))
	const ownTopicRows = await toOwnTopicRows(userId, topicRows)

	// only a public topic holds a profile order
	return ownTopicRows.map(({ topic }) => ({
		requestedId: topic.id,
		rowId: topic.id,
		isFeaturable: topic.visibility === "public",
	}))
}

// the podcast episodes a request names whose topics the user owns
async function loadOwnPodcastEpisodeRows(userId: string, podcastEpisodeIds: string[]): Promise<ProfileOrderRow[]> {
	const podcastEpisodeRows = await db
		.select({ id: podcastEpisodes.id, status: podcastEpisodes.status, topic: gatedTopicColumns })
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(inArray(podcastEpisodes.id, podcastEpisodeIds))

	// only a published podcast episode of a public topic holds a profile order
	return (await toOwnTopicRows(userId, podcastEpisodeRows)).map(({ id, status, topic }) => ({
		requestedId: id,
		rowId: id,
		isFeaturable: status === "published" && topic.visibility === "public",
	}))
}

// the films a request names by their podcast episodes, whose topics the user owns
async function loadOwnTopicVideoRows(userId: string, podcastEpisodeIds: string[]): Promise<ProfileOrderRow[]> {
	const filmRows = await db
		.select({
			id: topicVideos.id,
			podcastEpisodeId: topicVideos.podcastEpisodeId,
			status: topicVideos.status,
			podcastEpisodeStatus: podcastEpisodes.status,
			topic: gatedTopicColumns,
		})
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(inArray(topicVideos.podcastEpisodeId, podcastEpisodeIds))

	// only a ready film of a published podcast episode of a public topic holds a profile order
	return (await toOwnTopicRows(userId, filmRows)).map((filmRow) => ({
		requestedId: filmRow.podcastEpisodeId,
		rowId: filmRow.id,
		isFeaturable:
			filmRow.status === "ready" &&
			filmRow.podcastEpisodeStatus === "published" &&
			filmRow.topic.visibility === "public",
	}))
}

// the Topic Posts a request names that the user wrote, without an explainer Topic Post
async function loadOwnTopicPostRows(userId: string, topicPostIds: string[]): Promise<ProfileOrderRow[]> {
	const topicPostRows = await db
		.select({
			id: topicPosts.id,
			authorUserId: topicPosts.authorUserId,
			publishedAt: topicPosts.publishedAt,
			visibility: topics.visibility,
		})
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(and(inArray(topicPosts.id, topicPostIds), isNotExplainerTopicPost))

	// only a published Topic Post of a public topic holds a profile order
	return topicPostRows
		.filter(({ authorUserId }) => authorUserId === userId)
		.map(({ id, publishedAt, visibility }) => ({
			requestedId: id,
			rowId: id,
			isFeaturable: publishedAt !== null && visibility === "public",
		}))
}

// the rows whose topic's profile order the user may set
async function toOwnTopicRows<Row extends { topic: GatedTopic }>(userId: string, rows: Row[]): Promise<Row[]> {
	const isAllowedByRowIndex = await Promise.all(
		rows.map(({ topic }) => isAllowed(userId, "profile:setProfileOrder", topic)),
	)
	return rows.filter((_row, i) => isAllowedByRowIndex[i])
}

// each section's name in the event, and the read of the rows that a request's ids name
const PROFILE_ORDER_SECTIONS: Record<
	FeaturedOrderBatch["section"],
	{
		eventKind: "topic" | "podcastEpisode" | "topicVideo" | "topicPost"
		loadRows: (userId: string, requestedIds: string[]) => Promise<ProfileOrderRow[]>
	}
> = {
	topics: { eventKind: "topic", loadRows: loadOwnTopicRows },
	films: { eventKind: "topicVideo", loadRows: loadOwnTopicVideoRows },
	podcasts: { eventKind: "podcastEpisode", loadRows: loadOwnPodcastEpisodeRows },
	posts: { eventKind: "topicPost", loadRows: loadOwnTopicPostRows },
}

// apply the moves in order up to the first one that a rule rejects. returns how many applied, and the rule, or null
async function applyProfileOrderMoves(
	userId: string,
	{ section, moves }: FeaturedOrderBatch,
): Promise<{ appliedMoveCount: number; profileOrderRejection: ProfileOrderRejection | null }> {
	// the rows the user may move, in one read
	const requestedIds = moves.map(({ id }) => id)
	const profileOrderRows = await PROFILE_ORDER_SECTIONS[section].loadRows(userId, requestedIds)
	const rowByRequestedId = new Map(
		profileOrderRows.map((profileOrderRow) => [profileOrderRow.requestedId, profileOrderRow]),
	)

	// the moves before the first one that names no row of the user's, or a row that may not be featured
	const allowedMoves: { id: string; position: number }[] = []
	let profileOrderRejection: ProfileOrderRejection | null = null
	for (const { id, position } of moves) {
		// keep the reason, and drop the moves after it
		const profileOrderRow = rowByRequestedId.get(id)
		if (!profileOrderRow?.isFeaturable) {
			profileOrderRejection = profileOrderRow ? "notPublic" : "missing"
			break
		}
		allowedMoves.push({ id: profileOrderRow.rowId, position })
	}

	// stop if the first move was rejected
	if (allowedMoves.length === 0) {
		return { appliedMoveCount: 0, profileOrderRejection }
	}

	// write them together. a move past the section's limit is dropped with the moves after it
	const appliedMoveCount = await db.transaction((transaction) =>
		setProfileOrders({ section, ownerId: userId, moves: allowedMoves, transaction }),
	)
	return {
		appliedMoveCount,
		profileOrderRejection: appliedMoveCount < allowedMoves.length ? "full" : profileOrderRejection,
	}
}

// respond to one profile order request: apply the moves for the signed-in user, purge their profile, and report the
// changes
async function respondToProfileOrder(
	context: Context<AppEnv>,
	{ section, moves }: FeaturedOrderBatch,
): Promise<Response> {
	// reject a signed-out visitor
	const userId = currentUser(context)
	if (!userId) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// the owner's profile page shows the change at once, and each event names ids alone
	const { appliedMoveCount, profileOrderRejection } = await applyProfileOrderMoves(userId, { section, moves })
	for (const { id, position } of moves.slice(0, appliedMoveCount)) {
		trackEvent("social_profile_order_change", userId, {
			...toAnalyticsProperties(context),
			kind: PROFILE_ORDER_SECTIONS[section].eventKind,
			objectId: id,
			position,
		})
	}
	if (appliedMoveCount > 0) {
		await clearProfilePage(userId)
	}

	// a row that is missing, or is someone else's, reads as not found. each other rejection is a conflict that names
	// its rule
	if (profileOrderRejection === "missing") {
		return context.json({ error: "not found" }, 404)
	}
	if (profileOrderRejection === "notPublic") {
		return context.json(
			{
				error: "only a public topic and its published podcast episodes, ready films, and Topic Posts can be featured",
			},
			409,
		)
	}
	return profileOrderRejection === "full"
		? context.json({ error: "the profile's featured items are at their limit" }, 409)
		: context.json({ ok: true })
}

// the profile order routes, for a topic's owner and a Topic Post's author only
export const profileOrderRoute = new Hono<AppEnv>()
	.get("/profile-order", zValidator("query", profileRankChoicesQuery), async (context) => {
		// one page of what the signed-in user may feature on their own profile
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		return context.json(await loadProfileRankChoicesPage(userId, context.req.valid("query")))
	})
	.patch("/profile-order", zValidator("json", featuredOrderBatch), (context) =>
		respondToProfileOrder(context, context.req.valid("json")),
	)
	.patch("/topics/:id/profile-order", zValidator("json", featuredOrderPayload), (context) =>
		respondToProfileOrder(context, {
			section: "topics",
			moves: [{ id: context.req.param("id"), position: context.req.valid("json").position }],
		}),
	)
	.patch("/podcast-episodes/:id/profile-order", zValidator("json", featuredOrderPayload), (context) =>
		respondToProfileOrder(context, {
			section: "podcasts",
			moves: [{ id: context.req.param("id"), position: context.req.valid("json").position }],
		}),
	)
	.patch("/podcast-episodes/:id/video/profile-order", zValidator("json", featuredOrderPayload), (context) =>
		respondToProfileOrder(context, {
			section: "films",
			moves: [{ id: context.req.param("id"), position: context.req.valid("json").position }],
		}),
	)
	.patch("/topic-posts/:id/profile-order", zValidator("json", featuredOrderPayload), (context) =>
		respondToProfileOrder(context, {
			section: "posts",
			moves: [{ id: context.req.param("id"), position: context.req.valid("json").position }],
		}),
	)
