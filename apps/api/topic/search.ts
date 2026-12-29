// the site search's topic reader: the topics whose name contains the query, under the topic view rules in SQL, either
// the inspection Topics or the rest
import type { TopicSearchRow } from "@carlnotes/contracts/search"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import { db } from "@carlnotes/db"
import { toDiscoverableRepositoryFilter } from "@carlnotes/db/contentFilters"
import { topics } from "@carlnotes/db/schema/topics"
import { and, isNotNull, isNull, like, type SQL, sql } from "drizzle-orm"
import { toContainsLikePattern } from "../likePattern"
import { loadLatestPodcastEpisodeSummaries } from "../podcast/latestPodcastEpisodes"
import { loadSubscribedTopicIds, toTopicViewFilter } from "./permissions"

// who is searching, whether they are an admin, the trimmed query, the most rows to read, the filter a topic's tags
// must pass, and whether the search reads the inspection Topics or the rest
type SearchTopicsOptions = {
	userId: string | null
	isAdmin: boolean
	query: string
	limit: number
	topicTagFilter?: SQL
	isInspection: boolean
	isSkill?: boolean
}

/**
 * Returns the topics whose name contains the query and that the user may open, shortest name first, each with its
 * latest podcast episode the user may listen to and whether the user subscribes to it.
 */
export async function searchTopics(searchTopicsOptions: SearchTopicsOptions): Promise<TopicSearchRow[]> {
	const topicRows = await toTopicSearchQuery(searchTopicsOptions)
	if (topicRows.length === 0) {
		return []
	}

	// each topic's latest podcast episode, and the topics a signed-in user subscribes to
	const { userId } = searchTopicsOptions
	const [latestPodcastEpisodeByTopicId, subscribedTopicIds] = await Promise.all([
		loadLatestPodcastEpisodeSummaries(topicRows, userId),
		userId
			? loadSubscribedTopicIds(
					userId,
					topicRows.map((topicRow) => topicRow.id),
				)
			: Promise.resolve(null),
	])

	// shape each topic as a search row
	return topicRows.map((topicRow) => ({
		kind: "topic",
		id: topicRow.id,
		name: topicRow.name,
		path: toTopicPath(topicRow),
		date: topicRow.createdAt.toISOString(),
		count: topicRow.viewerCount,
		topic: {
			id: topicRow.id,
			name: topicRow.name,
			inspectionKind: topicRow.inspectionKind,
			packageSkill: topicRow.packageSkill,
			latestPodcastEpisode: latestPodcastEpisodeByTopicId.get(topicRow.id) ?? null,
			image: toTopicImageUrlsOrNull(topicRow.id, topicRow.imageHash),
		},
		subscriberCount: topicRow.subscriberCount,
		isSubscribed: subscribedTopicIds ? subscribedTopicIds.has(topicRow.id) : null,
	}))
}

/**
 * Returns the topic search's query: the name match under the view rules, shorter names first.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
export function toTopicSearchQuery({
	userId,
	isAdmin,
	query,
	limit,
	topicTagFilter,
	isSkill,
	isInspection,
}: SearchTopicsOptions) {
	// the name match, with the typed characters escaped so none acts as a wildcard, among the inspection Topics or the rest
	const isNameMatch = like(sql`lower(${topics.name})`, toContainsLikePattern(query))
	const isKindMatch = isInspection
		? isNotNull(topics.inspectionKind)
		: isSkill
			? isNotNull(topics.packageSkill)
			: and(isNull(topics.inspectionKind), isNull(topics.packageSkill))

	// an admin may open every topic, and everyone else the topics the view rules allow
	return db
		.select({
			id: topics.id,
			name: topics.name,
			inspectionKind: topics.inspectionKind,
			packageSkill: topics.packageSkill,
			ownerId: topics.ownerId,
			visibility: topics.visibility,
			imageHash: topics.imageHash,
			createdAt: topics.createdAt,
			viewerCount: topics.viewerCount,
			subscriberCount: topics.subscriberCount,
		})
		.from(topics)
		.where(
			and(
				isNameMatch,
				isKindMatch,
				isAdmin ? undefined : toTopicViewFilter(userId),
				topicTagFilter,
				isInspection ? toDiscoverableRepositoryFilter() : undefined,
			),
		)
		.orderBy(sql`length(${topics.name})`, topics.id)
		.limit(limit)
}
