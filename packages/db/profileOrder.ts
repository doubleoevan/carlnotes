// a topic's, a podcast episode's, and a film's position among the rows their topic's owner featured on their profile,
// and a Topic Post's among the ones its author featured on theirs: the write, within each section's limit except the
// Topic Posts', which have none, and the releases that a visibility change, a delete, a removed podcast episode, and a
// deleted Topic Post share

import {
	PROFILE_PODCAST_EPISODE_LIMIT,
	PROFILE_TOPIC_LIMIT,
	PROFILE_TOPIC_VIDEO_LIMIT,
} from "@carlnotes/contracts/profilePage"
import type { FeaturedOrderBatch } from "@carlnotes/contracts/topicPayloads"
import { and, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm"
import {
	type FeaturedOrder,
	type FeaturedOrderMove,
	releaseFeaturedOrder,
	releaseFeaturedOrders,
	setFeaturedOrders,
} from "./featuredOrder"
import { type DbHandle, type DbTransaction, db } from "./index"
import { podcastEpisodes, topicVideos } from "./schema/podcast"
import { topicPosts } from "./schema/topicPosts"
import { topics } from "./schema/topics"

// the order each section of a profile holds, and how many rows it may feature. a person's Topic Posts have no limit
const PROFILE_ORDERS: Record<
	FeaturedOrderBatch["section"],
	{ toFeaturedOrder: (ownerIds: string[]) => FeaturedOrder; limit?: number }
> = {
	topics: { toFeaturedOrder: toTopicProfileOrder, limit: PROFILE_TOPIC_LIMIT },
	films: { toFeaturedOrder: toTopicVideoProfileOrder, limit: PROFILE_TOPIC_VIDEO_LIMIT },
	podcasts: { toFeaturedOrder: toPodcastEpisodeProfileOrder, limit: PROFILE_PODCAST_EPISODE_LIMIT },
	posts: { toFeaturedOrder: toTopicPostProfileOrder },
}

/**
 * Moves rows of one section among the ones a person featured on their profile, one after another, inside the caller's
 * transaction. Position 0 clears a row. A film's id is its own. Returns how many of the moves applied: a move that
 * would feature another row past the section's limit stops there.
 */
export function setProfileOrders({
	section,
	ownerId,
	moves,
	transaction,
}: {
	section: FeaturedOrderBatch["section"]
	ownerId: string
	moves: FeaturedOrderMove[]
	transaction: DbTransaction
}): Promise<number> {
	const { toFeaturedOrder, limit } = PROFILE_ORDERS[section]
	return setFeaturedOrders({ featuredOrder: toFeaturedOrder([ownerId]), moves, limit, transaction })
}

/**
 * Clears a topic's profile order and the profile orders of its podcast episodes, their films, and its Topic Posts,
 * closing the gaps among the featured items of the topic's owner and of each post's author. Sends the same number of
 * statements however many were featured. Returns the ids of the users whose featured items changed.
 */
export async function releaseTopicProfileOrders(topicId: string, handle: DbHandle = db): Promise<string[]> {
	// the topic's owner, whose featured items the topic, its podcast episodes, and their films sit among
	const [topicRow] = await handle.select({ ownerId: topics.ownerId }).from(topics).where(eq(topics.id, topicId))
	if (!topicRow) {
		return []
	}

	// the topic's featured Topic Posts, released together among their authors' featured items
	const featuredTopicPostRows = await handle
		.select({ id: topicPosts.id, ownerId: topicPosts.authorUserId })
		.from(topicPosts)
		.where(and(eq(topicPosts.topicId, topicId), isNotNull(topicPosts.profileOrder)))
	const authorUserIds = await releaseFeaturedRowsOfOwners({
		toFeaturedOrder: toTopicPostProfileOrder,
		featuredRows: featuredTopicPostRows,
		handle,
	})

	// the topic's featured podcast episodes, and the featured films of its podcast episodes
	const featuredPodcastEpisodeRows = await handle
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(and(eq(podcastEpisodes.topicId, topicId), isNotNull(podcastEpisodes.profileOrder)))
	const podcastEpisodeOwnerIds = await releaseFeaturedRowsOfOwners({
		toFeaturedOrder: toPodcastEpisodeProfileOrder,
		featuredRows: featuredPodcastEpisodeRows.map(({ id }) => ({ id, ownerId: topicRow.ownerId })),
		handle,
	})
	const filmOwnerIds = await releaseFeaturedTopicVideos(eq(podcastEpisodes.topicId, topicId), handle)

	// then the topic's own featured position
	const isTopicOrderReleased = await releaseFeaturedOrder({
		featuredOrder: toTopicProfileOrder([topicRow.ownerId]),
		id: topicId,
		handle,
	})

	// the owner if their featured items changed, and each author whose post was released, each named once
	return [
		...new Set([
			...(isTopicOrderReleased ? [topicRow.ownerId] : []),
			...podcastEpisodeOwnerIds,
			...filmOwnerIds,
			...authorUserIds,
		]),
	]
}

/**
 * Clears a podcast episode's profile order and closes the gap among its topic's owner's featured items. Returns the owner's id
 * if it had one, or null.
 */
export async function releasePodcastEpisodeProfileOrder(
	podcastEpisodeId: string,
	handle: DbHandle = db,
): Promise<string | null> {
	// the owner of the podcast episode's topic. an episode whose topic is gone is not featured
	const [ownerRow] = await handle
		.select({ ownerId: topics.ownerId })
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (!ownerRow) {
		return null
	}

	// release its featured position among that owner's featured podcast episodes
	const isReleased = await releaseFeaturedOrder({
		featuredOrder: toPodcastEpisodeProfileOrder([ownerRow.ownerId]),
		id: podcastEpisodeId,
		handle,
	})
	return isReleased ? ownerRow.ownerId : null
}

/**
 * Clears the profile order of the films of the given podcast episodes, closing the gaps among the featured films of
 * each topic's owner. Returns the ids of the owners whose featured items changed.
 */
export function releaseTopicVideoProfileOrders(podcastEpisodeIds: string[], handle: DbHandle = db): Promise<string[]> {
	return releaseFeaturedTopicVideos(inArray(topicVideos.podcastEpisodeId, podcastEpisodeIds), handle)
}

// release the featured films a filter keeps, each among the featured films of its topic's owner. returns the ids of the
// owners whose featured items changed, each named once
async function releaseFeaturedTopicVideos(filmFilter: SQL, handle: DbHandle): Promise<string[]> {
	// each featured film with its topic's owner
	const featuredFilmRows = await handle
		.select({ id: topicVideos.id, ownerId: topics.ownerId })
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(and(filmFilter, isNotNull(topicVideos.profileOrder)))

	// release them among each owner's featured films
	return releaseFeaturedRowsOfOwners({
		toFeaturedOrder: toTopicVideoProfileOrder,
		featuredRows: featuredFilmRows,
		handle,
	})
}

// release featured rows of one section together, each among its owner's featured rows. returns the owners' ids, each
// named once
async function releaseFeaturedRowsOfOwners({
	toFeaturedOrder,
	featuredRows,
	handle,
}: {
	toFeaturedOrder: (ownerIds: string[]) => FeaturedOrder
	featuredRows: { id: string; ownerId: string }[]
	handle: DbHandle
}): Promise<string[]> {
	const ownerIds = [...new Set(featuredRows.map(({ ownerId }) => ownerId))]
	await releaseFeaturedOrders({
		featuredOrder: toFeaturedOrder(ownerIds),
		ids: featuredRows.map(({ id }) => id),
		handle,
	})
	return ownerIds
}

/**
 * Clears a Topic Post's profile order and closes the gap among its author's featured items. Returns the author's id if it had
 * one, or null.
 */
export async function releaseTopicPostProfileOrder(topicPostId: string, handle: DbHandle = db): Promise<string | null> {
	// the post's author, whose featured items it sits among
	const [topicPostRow] = await handle
		.select({ authorUserId: topicPosts.authorUserId })
		.from(topicPosts)
		.where(eq(topicPosts.id, topicPostId))
	if (!topicPostRow) {
		return null
	}

	// release its featured position among that author's featured Topic Posts
	const isReleased = await releaseFeaturedOrder({
		featuredOrder: toTopicPostProfileOrder([topicPostRow.authorUserId]),
		id: topicPostId,
		handle,
	})
	return isReleased ? topicPostRow.authorUserId : null
}

// the order of the topics each owner featured on their profile
function toTopicProfileOrder(ownerIds: string[]): FeaturedOrder {
	return {
		table: topics,
		columnKey: "profileOrder",
		scopeFilter: inArray(topics.ownerId, ownerIds),
		ownerIdSql: sql`${topics.ownerId}`,
	}
}

// the order of the podcast episodes each owner featured on their profile, which are episodes of that owner's topics
function toPodcastEpisodeProfileOrder(ownerIds: string[]): FeaturedOrder {
	return {
		table: podcastEpisodes,
		columnKey: "profileOrder",
		scopeFilter: toOwnerPodcastEpisodeFilter(ownerIds),
		ownerIdSql: sql`(select owner_topics.owner_id from ${topics} owner_topics where owner_topics.id = ${podcastEpisodes.topicId})`,
	}
}

// the order of the films each owner featured on their profile, which are films of the podcast episodes of that owner's
// topics
function toTopicVideoProfileOrder(ownerIds: string[]): FeaturedOrder {
	const ownerPodcastEpisodeIds = db
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(toOwnerPodcastEpisodeFilter(ownerIds))
	return {
		table: topicVideos,
		columnKey: "profileOrder",
		scopeFilter: inArray(topicVideos.podcastEpisodeId, ownerPodcastEpisodeIds),
		ownerIdSql: sql`(select owner_topics.owner_id from ${podcastEpisodes} owner_episodes join ${topics} owner_topics on owner_topics.id = owner_episodes.topic_id where owner_episodes.id = ${topicVideos.podcastEpisodeId})`,
	}
}

// the filter for the podcast episodes of the owners' topics
function toOwnerPodcastEpisodeFilter(ownerIds: string[]): SQL {
	const ownerTopicIds = db.select({ id: topics.id }).from(topics).where(inArray(topics.ownerId, ownerIds))
	return inArray(podcastEpisodes.topicId, ownerTopicIds)
}

// the order of the Topic Posts each author featured on their profile
function toTopicPostProfileOrder(authorUserIds: string[]): FeaturedOrder {
	return {
		table: topicPosts,
		columnKey: "profileOrder",
		scopeFilter: inArray(topicPosts.authorUserId, authorUserIds),
		ownerIdSql: sql`${topicPosts.authorUserId}`,
	}
}
