// the ids of the home's cards: the home topics, Topic Videos, podcast episodes, and Topic Posts, the featured ones first and
// then the trending or newest ones to fill, and the week's new Topic Videos, podcast episodes, and Topic Posts, from one
// cached read every replica shares. an admin block takes its user's topics, their podcast episodes and Topic Videos, and the
// Topic Posts the user wrote out of every list, and the featured-only switch leaves every list its featured rows alone

import {
	HOME_PODCAST_EPISODE_COUNT,
	HOME_TOPIC_COUNT,
	HOME_TOPIC_POST_COUNT,
	NEW_PODCAST_EPISODE_DAYS,
	NEW_TOPIC_POST_DAYS,
} from "@carlnotes/contracts/home"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db, isPublicAndShown } from "@carlnotes/db"
import { isNotExplainerTopicPost, toNotAdminBlockedAuthorFilter } from "@carlnotes/db/contentFilters"
import { loadSpendControlSettings } from "@carlnotes/db/dailySpendCutoffs"
import { cacheJson } from "@carlnotes/db/redis"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { HOME_CARD_IDS_KEY } from "@carlnotes/db/topicFeedCaches"
import { and, asc, desc, eq, gte, isNotNull, isNull, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"

// how long every replica serves the same ids before one reads them again
const HOME_CARD_IDS_TTL_MS = 60_000

// how many published podcast episodes and how many published Topic Posts the home read takes before keeping one per
// topic, and the most new podcast episodes and the most new Topic Posts of a week the home shows
const PODCAST_EPISODE_CANDIDATE_LIMIT = 60
const TOPIC_POST_CANDIDATE_LIMIT = 60
const NEW_PODCAST_EPISODE_LIMIT = 100
const NEW_TOPIC_POST_LIMIT = 100

// the home topic ids, the podcast episode ids of the home Topic Videos and the newest Topic Videos, the home and newest podcast
// episode ids, and the home and newest Topic Post ids, each in the order the home shows them. the Topic Video lists and the
// newest Topic Post ids are optional. ids cached before they were read have none
export type HomeCardIds = {
	homeTopicIds: string[]
	homeTopicVideoPodcastEpisodeIds?: string[]
	newestTopicVideoPodcastEpisodeIds?: string[]
	homePodcastEpisodeIds: string[]
	newestPodcastEpisodeIds: string[]
	// the featured and newest Topic Posts, then the week's
	homeTopicPostIds?: string[]
	newestTopicPostIds?: string[]
}

/**
 * Returns the ids of the home's cards, read through the shared cache: the featured topics in their order and then the trending
 * public shown topics until twelve, the featured podcast episodes and then the most listened published ones of public
 * shown topics, one per topic, until twelve, the featured Topic Posts and then the newest published ones of public shown
 * topics, one per topic, until twelve, and the podcast episodes and the Topic Posts of public shown topics published
 * in the last week. The Topic Videos follow the podcast episodes' rules, over the podcast episodes that have a ready Topic Video.
 * No list holds a row of a topic whose owner is under an admin block or a Topic Post whose author is, and every list
 * holds its featured rows alone while the featured-only switch is on.
 */
export function loadHomeCardIds(): Promise<HomeCardIds> {
	return cacheJson({ key: HOME_CARD_IDS_KEY, ttlMs: HOME_CARD_IDS_TTL_MS, load: loadHomeCardIdsFromDatabase })
}

// read the seven id lists from the database
async function loadHomeCardIdsFromDatabase(): Promise<HomeCardIds> {
	// whether an admin limited the home to its featured rows
	const { isHomeFeaturedOnly: isFeaturedOnly } = await loadSpendControlSettings()

	// the seven reads together, in the order the home shows their sections
	const [
		homeTopicIds,
		homeTopicVideoPodcastEpisodeIds,
		newestTopicVideoPodcastEpisodeIds,
		homePodcastEpisodeIds,
		newestPodcastEpisodeIds,
		homeTopicPostIds,
		newestTopicPostIds,
	] = await Promise.all([
		loadHomeTopicIds({ isFeaturedOnly }),
		loadHomePodcastEpisodeIds({ isTopicVideoSection: true, isFeaturedOnly }),
		loadNewestPodcastEpisodeIds({ isTopicVideoSection: true, isFeaturedOnly }),
		loadHomePodcastEpisodeIds({ isTopicVideoSection: false, isFeaturedOnly }),
		loadNewestPodcastEpisodeIds({ isTopicVideoSection: false, isFeaturedOnly }),
		loadHomeTopicPostIds({ isFeaturedOnly }),
		loadNewestTopicPostIds({ isFeaturedOnly }),
	])

	// each list under its name
	return {
		homeTopicIds,
		homeTopicVideoPodcastEpisodeIds,
		newestTopicVideoPodcastEpisodeIds,
		homePodcastEpisodeIds,
		newestPodcastEpisodeIds,
		homeTopicPostIds,
		newestTopicPostIds,
	}
}

// whether a home read takes the rows an admin featured alone
type HomeReadOptions = { isFeaturedOnly: boolean }

// a topic the home may list. it is public and shown, and its owner is under no admin block
const isTopicListedOnHome = and(isPublicAndShown, toNotAdminBlockedAuthorFilter(topics.ownerId))

// the featured topics the home may list in their order, then the trending ones: most viewed, then most followed, then
// newest
async function loadHomeTopicIds({ isFeaturedOnly }: HomeReadOptions): Promise<string[]> {
	const topicRows = await db
		.select({ id: topics.id })
		.from(topics)
		.where(and(isTopicListedOnHome, toFeaturedOnlyFilter({ homeOrderColumn: topics.homeOrder, isFeaturedOnly })))
		.orderBy(
			sql`${topics.homeOrder} is null`,
			asc(topics.homeOrder),
			desc(topics.viewerCount),
			desc(topics.subscriberCount),
			desc(topics.createdAt),
		)
		.limit(HOME_TOPIC_COUNT)
	return topicRows.map((topicRow) => topicRow.id)
}

// the column that holds a row's home order, and whether the read takes the featured rows alone
type ToFeaturedOnlyFilterOptions = HomeReadOptions & { homeOrderColumn: AnyPgColumn }

// the filter that leaves a featured-only read the rows that hold a home order, or no filter for a read of every row
function toFeaturedOnlyFilter({ homeOrderColumn, isFeaturedOnly }: ToFeaturedOnlyFilterOptions): SQL | undefined {
	return isFeaturedOnly ? isNotNull(homeOrderColumn) : undefined
}

// whether a home read covers the podcast episodes that have a ready Topic Video, in their Topic Videos' order, or all of them, and
// whether it takes the featured rows alone
type HomePodcastEpisodeReadOptions = HomeReadOptions & { isTopicVideoSection: boolean }

// the published podcast episodes of the topics the home may list
const isPublishedPodcastEpisodeOfListedTopic = and(
	eq(podcastEpisodes.status, "published"),
	isNotNull(podcastEpisodes.publishedAt),
	isTopicListedOnHome,
)

// the featured published podcast episodes of the topics the home may list in their order, then the most listened, newest
// first among ties, one per topic. a Topic Video read takes the ones with a ready Topic Video, in their Topic Videos' order, each named by
// its podcast episode's id. the featured rows and the ranked rows are two reads, so each sorts on its own column
async function loadHomePodcastEpisodeIds({
	isTopicVideoSection,
	isFeaturedOnly,
}: HomePodcastEpisodeReadOptions): Promise<string[]> {
	// the featured podcast episodes in their order, and the ranked ones unless the read takes the featured ones alone
	const homeOrderColumn = toPodcastEpisodeHomeOrderColumn(isTopicVideoSection)
	const [featuredPodcastEpisodeRows, rankedPodcastEpisodeRows] = await Promise.all([
		toHomePodcastEpisodeQuery(isTopicVideoSection)
			.where(and(isPublishedPodcastEpisodeOfListedTopic, isNotNull(homeOrderColumn)))
			.orderBy(asc(homeOrderColumn), ...PODCAST_EPISODE_RANK_ORDER)
			.limit(PODCAST_EPISODE_CANDIDATE_LIMIT),
		isFeaturedOnly
			? []
			: toHomePodcastEpisodeQuery(isTopicVideoSection)
					.where(and(isPublishedPodcastEpisodeOfListedTopic, isNull(homeOrderColumn)))
					.orderBy(...PODCAST_EPISODE_RANK_ORDER)
					.limit(PODCAST_EPISODE_CANDIDATE_LIMIT),
	])

	// one podcast episode per topic among the candidates, the featured ones first, in the order read
	const candidateRows = [...featuredPodcastEpisodeRows, ...rankedPodcastEpisodeRows].slice(
		0,
		PODCAST_EPISODE_CANDIDATE_LIMIT,
	)
	return toFirstIdsPerTopic(candidateRows, HOME_PODCAST_EPISODE_COUNT)
}

// the order the home ranks podcast episodes in: the most listened first, the newest first among ties
const PODCAST_EPISODE_RANK_ORDER = [desc(podcastEpisodes.listenerCount), desc(podcastEpisodes.publishedAt)]

// the column that holds a podcast episode's home order. a Topic Video read orders by the one on the Topic Video's own row
function toPodcastEpisodeHomeOrderColumn(isTopicVideoSection: boolean): AnyPgColumn {
	return isTopicVideoSection ? topicVideos.homeOrder : podcastEpisodes.homeOrder
}

// the read of podcast episodes with their topics, joined to the ready Topic Videos if the read is the Topic Videos'
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
function toHomePodcastEpisodeQuery(isTopicVideoSection: boolean) {
	const podcastEpisodeQuery = db
		.select({ id: podcastEpisodes.id, topicId: podcastEpisodes.topicId })
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.$dynamic()

	// a Topic Video read reaches a podcast episode only through its ready Topic Video
	return isTopicVideoSection
		? podcastEpisodeQuery.innerJoin(topicVideos, isReadyTopicVideoOfPodcastEpisode)
		: podcastEpisodeQuery
}

// a Topic Video row that is ready and belongs to the podcast episode
export const isReadyTopicVideoOfPodcastEpisode = and(
	eq(topicVideos.podcastEpisodeId, podcastEpisodes.id),
	eq(topicVideos.status, "ready"),
)

// a Topic Post the home may list. its topic is one the home may list, its author is under no admin block, and it is not
// an explainer Topic Post
const isTopicPostListedOnHome = and(
	isTopicListedOnHome,
	toNotAdminBlockedAuthorFilter(topicPosts.authorUserId),
	isNotExplainerTopicPost,
)

// the featured published Topic Posts the home may list in their order, then the newest, one per topic
async function loadHomeTopicPostIds({ isFeaturedOnly }: HomeReadOptions): Promise<string[]> {
	// the published posts the home may list, the featured ones first
	const featuredOnlyFilter = toFeaturedOnlyFilter({ homeOrderColumn: topicPosts.homeOrder, isFeaturedOnly })
	const topicPostRows = await db
		.select({ id: topicPosts.id, topicId: topicPosts.topicId })
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(and(isNotNull(topicPosts.publishedAt), isTopicPostListedOnHome, featuredOnlyFilter))
		.orderBy(sql`${topicPosts.homeOrder} is null`, asc(topicPosts.homeOrder), desc(topicPosts.publishedAt))
		.limit(TOPIC_POST_CANDIDATE_LIMIT)

	// one Topic Post per topic, in the order read
	return toFirstIdsPerTopic(topicPostRows, HOME_TOPIC_POST_COUNT)
}

// the Topic Posts the home may list that were published in the last week, newest first, featured or not unless the read
// takes the featured rows alone
async function loadNewestTopicPostIds({ isFeaturedOnly }: HomeReadOptions): Promise<string[]> {
	// the week starts seven days back
	const publishedSince = new Date(Date.now() - NEW_TOPIC_POST_DAYS * DAY_MS)

	// the week's published posts the home may list
	const featuredOnlyFilter = toFeaturedOnlyFilter({ homeOrderColumn: topicPosts.homeOrder, isFeaturedOnly })
	const topicPostRows = await db
		.select({ id: topicPosts.id })
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(and(gte(topicPosts.publishedAt, publishedSince), isTopicPostListedOnHome, featuredOnlyFilter))
		.orderBy(desc(topicPosts.publishedAt))
		// ponytail: limits a burst week. page on the server past it
		.limit(NEW_TOPIC_POST_LIMIT)
	return topicPostRows.map((topicPostRow) => topicPostRow.id)
}

/**
 * Returns the ids of the first row read of each topic, in the order read, up to a count.
 */
export function toFirstIdsPerTopic(rows: { id: string; topicId: string | null }[], count: number): string[] {
	// the topics with a row shown, and the ids kept
	const shownTopicIds = new Set<string>()
	const rowIds: string[] = []
	for (const row of rows) {
		if (rowIds.length >= count) {
			break
		}
		// the first row read for a topic is the one the home shows
		if (row.topicId && !shownTopicIds.has(row.topicId)) {
			shownTopicIds.add(row.topicId)
			rowIds.push(row.id)
		}
	}
	return rowIds
}

// the podcast episodes of the topics the home may list that were published in the last week, newest first. a Topic Video read
// takes the ones with a ready Topic Video, each named by its podcast episode's id
async function loadNewestPodcastEpisodeIds({
	isTopicVideoSection,
	isFeaturedOnly,
}: HomePodcastEpisodeReadOptions): Promise<string[]> {
	// the week starts seven days back
	const publishedSince = new Date(Date.now() - NEW_PODCAST_EPISODE_DAYS * DAY_MS)
	const isPublishedThisWeek = gte(podcastEpisodes.publishedAt, publishedSince)

	// the week's published podcast episodes the home may list
	const homeOrderColumn = toPodcastEpisodeHomeOrderColumn(isTopicVideoSection)
	const featuredOnlyFilter = toFeaturedOnlyFilter({ homeOrderColumn, isFeaturedOnly })
	const podcastEpisodeRows = await toHomePodcastEpisodeQuery(isTopicVideoSection)
		.where(and(isPublishedPodcastEpisodeOfListedTopic, isPublishedThisWeek, featuredOnlyFilter))
		.orderBy(desc(podcastEpisodes.publishedAt))
		// ponytail: limits a burst week. page on the server past it
		.limit(NEW_PODCAST_EPISODE_LIMIT)
	return podcastEpisodeRows.map((podcastEpisodeRow) => podcastEpisodeRow.id)
}
