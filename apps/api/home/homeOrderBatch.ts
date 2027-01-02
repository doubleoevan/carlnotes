// Apply an admin's home moves in order with one lock and one write per affected order.
import { type FeaturedOrderBatch, HOME_FEATURED_LIMIT } from "@carlnotes/contracts/topicPayloads"
import { db, isPublicAndShown } from "@carlnotes/db"
import { type FeaturedOrderMove, setFeaturedOrders } from "@carlnotes/db/featuredOrder"
import { releaseTopicPodcastEpisodeHomeOrders } from "@carlnotes/db/podcastEpisodeHomeOrder"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray } from "drizzle-orm"
import { clearHomeCaches, type HomeOrderResult } from "../topic/homeOrder"

const sectionTables = { topics, films: topicVideos, podcasts: podcastEpisodes, posts: topicPosts }
type HomeOrderRow = { requestedId: string; rowId: string; canFeature: boolean }

// Read the rows and their public visibility together. A missing public join still allows a clear.
async function loadHomeOrderRows(section: FeaturedOrderBatch["section"], ids: string[]): Promise<HomeOrderRow[]> {
	if (section === "topics") {
		const rows = await db
			.select({ id: topics.id, visibility: topics.visibility })
			.from(topics)
			.where(inArray(topics.id, ids))
		return rows.map(({ id, visibility }) => ({ requestedId: id, rowId: id, canFeature: visibility === "public" }))
	}

	// A post needs a publication date and a visible topic.
	if (section === "posts") {
		const rows = await db
			.select({ id: topicPosts.id, publishedAt: topicPosts.publishedAt, publicTopicId: topics.id })
			.from(topicPosts)
			.leftJoin(topics, and(eq(topics.id, topicPosts.topicId), isPublicAndShown))
			.where(inArray(topicPosts.id, ids))
		return rows.map(({ id, publishedAt, publicTopicId }) => ({
			requestedId: id,
			rowId: id,
			canFeature: Boolean(publishedAt && publicTopicId),
		}))
	}

	// A podcast and its film share the publication and topic gates.
	const publicTopic = and(eq(topics.id, podcastEpisodes.topicId), isPublicAndShown)
	if (section === "podcasts") {
		const rows = await db
			.select({ id: podcastEpisodes.id, status: podcastEpisodes.status, publicTopicId: topics.id })
			.from(podcastEpisodes)
			.leftJoin(topics, publicTopic)
			.where(inArray(podcastEpisodes.id, ids))
		return rows.map(({ id, status, publicTopicId }) => ({
			requestedId: id,
			rowId: id,
			canFeature: status === "published" && Boolean(publicTopicId),
		}))
	}

	// A film is addressed by episode id but ranked by its own id.
	const films = await db
		.select({
			id: topicVideos.id,
			episodeId: topicVideos.podcastEpisodeId,
			status: topicVideos.status,
			episodeStatus: podcastEpisodes.status,
			publicTopicId: topics.id,
		})
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.leftJoin(topics, publicTopic)
		.where(inArray(topicVideos.podcastEpisodeId, ids))
	return films.map((film) => ({
		requestedId: film.episodeId,
		rowId: film.id,
		canFeature: film.status === "ready" && film.episodeStatus === "published" && Boolean(film.publicTopicId),
	}))
}

/** Preserve all moves before the first missing or ineligible row, then invalidate the home once. */
export async function applyHomeOrderMoves({ section, moves }: FeaturedOrderBatch): Promise<HomeOrderResult> {
	const rows = await loadHomeOrderRows(
		section,
		moves.map((move) => move.id),
	)
	const byRequestedId = new Map(rows.map((row) => [row.requestedId, row]))
	const allowedMoves: FeaturedOrderMove[] = []
	let result: HomeOrderResult = "ranked"
	for (const { id, position } of moves) {
		// A private topic cannot move, even to zero. Other sections always allow clearing.
		const row = byRequestedId.get(id)
		if (!row || (!row.canFeature && (section === "topics" || position !== 0))) {
			result = row ? "notPublic" : "missing"
			break
		}
		allowedMoves.push({ id: row.rowId, position })
	}

	// Do not purge or take the order lock for a rejected first move.
	if (!allowedMoves.length) {
		return result
	}
	const appliedCount = await db.transaction(async (transaction) => {
		const movedTopicIds = new Set<string>()
		const applied = await setFeaturedOrders({
			limit: HOME_FEATURED_LIMIT,
			featuredOrder: { table: sectionTables[section], columnKey: "homeOrder" },
			moves: allowedMoves,
			onMove: section === "topics" ? (id) => movedTopicIds.add(id) : undefined,
			transaction,
		})

		// Release the media of explicitly moved topics, keeping those that merely shifted.
		if (movedTopicIds.size) {
			await releaseTopicPodcastEpisodeHomeOrders([...movedTopicIds], transaction)
		}
		return applied
	})
	// Purge only for moves that took effect.
	if (appliedCount) {
		await clearHomeCaches()
	}
	return appliedCount < allowedMoves.length ? "full" : result
}
