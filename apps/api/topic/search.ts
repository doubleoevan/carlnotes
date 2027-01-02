// the site search's topic reader: topics of one kind whose name contains the query, under the topic view rules in SQL
import type { TopicKind } from "@carlnotes/contracts/enums"
import { packageSkill, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import type { TopicSearchRow } from "@carlnotes/contracts/search"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { toDiscoverableRepositoryFilter } from "@carlnotes/db/contentFilters"
import { packageSkills } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, like, type SQL, sql } from "drizzle-orm"
import { toContainsLikePattern } from "../likePattern"
import { loadLatestPodcastEpisodeSummaries } from "../podcast/latestPodcastEpisodes"
import { loadSubscribedTopicIds, toFindableTopicFilter, toTopicViewFilter } from "./permissions"

// who is searching, whether they are an admin, the trimmed query, the most rows to read, the filter a topic's tags
// must pass, and the kind of Topic to read
type SearchTopicsOptions = {
	userId: string | null
	isAdmin: boolean
	query: string
	limit: number
	topicTagFilter?: SQL
	topicKind: TopicKind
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
			topicKind: topicRow.topicKind,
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
 * Returns permitted Topics by title or qualified package, shorter names first.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
export function toTopicSearchQuery({ userId, isAdmin, query, limit, topicTagFilter, topicKind }: SearchTopicsOptions) {
	// Escape typed wildcards in title searches.
	const titleMatch = like(sql`lower(${topics.name})`, toContainsLikePattern(query))
	// Require the registry prefix for a package lookup and preserve case-sensitive module paths.
	const isNameMatch = topicKind === "skill" ? toSkillSearchFilter(query, titleMatch) : titleMatch

	// the topics that the view rules allow, and for an admin also every topic that isn't an Inspection
	return db
		.select({
			id: topics.id,
			name: topics.name,
			topicKind: topics.topicKind,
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
				eq(topics.topicKind, topicKind),
				toFindableTopicFilter({ isAdmin, viewFilter: toTopicViewFilter(userId) }),
				topicTagFilter,
				isInspectionTopic({ topicKind }) ? toDiscoverableRepositoryFilter() : undefined,
			),
		)
		.orderBy(sql`length(${topics.name})`, topics.id)
		.limit(limit)
}

function toSkillSearchFilter(query: string, titleMatch: SQL) {
	// Keep the rest of a Maven coordinate intact after the registry delimiter.
	const registrySeparator = query.indexOf(":")
	if (registrySeparator < 1) {
		return titleMatch
	}
	const parsedPackage = packageSkill.safeParse({
		registry: query.slice(0, registrySeparator),
		name: query.slice(registrySeparator + 1),
	})
	if (!parsedPackage.success) {
		return titleMatch
	}
	// Treat a qualified query as one exact package lookup, even when a title also matches.
	const packageKey = skillPackageKey(parsedPackage.data)
	return sql`${topics.id} = (select ${packageSkills.topicId} from ${packageSkills} where ${packageSkills.name} = ${packageKey})`
}
