import { toInspectionRepositoryGrantFilter } from "@carlnotes/db/topicViewAccess"
// one page of the topic feed's own or followed section, with the section's tags and the topics the chat picker names

import type { CardsPagePosition } from "@carlnotes/contracts/cardPages"
import { TOPIC_CHOICES_LIMIT, TOPICS_PER_PAGE, type TopicFeedQuery } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, desc, type SQL, sql } from "drizzle-orm"
import { loadPrivateInspectionNames } from "../inspection/inspectionTopicNames"
import { toTopicTagFilter } from "../search/searchFilters"
import { topicFeedUpdatedAt } from "../seo"
import { toMillisecondSortColumn } from "../tableSorts"
import { loadTopicRowPage, toTopicFeedKindFilter } from "../topicRowPages"

// the filter of the section's topics, the zero-based page, the feed's tag, kind, and sort choices, and whether the
// user owns the section's topics
type LoadUserTopicSectionOptions = {
	sectionFilter: SQL | undefined
	page?: number
	topicFeedQuery?: TopicFeedQuery
	isOwnedSection?: boolean
}

// the page's topics and where it sits, every tag of the section, and the first topics' names if the topics matching
// the feed's choices fill more than one page
type UserTopicSection = {
	topicRows: (typeof topics.$inferSelect)[]
	pagePosition: CardsPagePosition
	allTags: string[]
	topicChoices?: { id: string; name: string }[]
}

/**
 * Loads one page of the user's own or followed topics that match the feed's tags and kind, newest first or trending,
 * with every tag of the section, whatever the feed's choices.
 */
export async function loadUserTopicSection({
	sectionFilter,
	page = 0,
	topicFeedQuery,
	isOwnedSection = false,
}: LoadUserTopicSectionOptions): Promise<UserTopicSection> {
	// the topics that match the feed's tags and kind, in the feed's order
	const topicFilter = and(
		sectionFilter,
		toTopicTagFilter({ tags: topicFeedQuery?.tags ?? [], tagMatch: topicFeedQuery?.tagMatchMode ?? "any" }),
		toTopicFeedKindFilter(topicFeedQuery?.topicFeedKindsQuery),
	)
	const topicOrder = topicFeedQuery?.isTrending ? toTrendingOrder() : [desc(topics.createdAt)]

	// the page, the section's distinct tags, and the names of the first matching topics
	const [{ rows: topicRows, position: pagePosition }, tagRows, topicChoiceRows] = await Promise.all([
		loadTopicRowPage({ topicFilter, order: topicOrder, page, pageSize: TOPICS_PER_PAGE }),
		db
			.selectDistinct({ tag: sql<string>`unnest(${topics.tags})` })
			.from(topics)
			.where(and(sectionFilter, toInspectionRepositoryGrantFilter())),
		db
			.select({
				id: topics.id,
				name: topics.name,
				visibility: topics.visibility,
				topicKind: topics.topicKind,
				inspectionKind: topics.inspectionKind,
			})
			.from(topics)
			.where(topicFilter)
			.orderBy(...topicOrder, asc(topics.id))
			.limit(TOPIC_CHOICES_LIMIT),
	])
	const userTopicSection = { topicRows, pagePosition, allTags: tagRows.map((tagRow) => tagRow.tag) }

	// leave out the topic choices if one page holds every match
	if (pagePosition.totalCount <= TOPICS_PER_PAGE) {
		return userTopicSection
	}
	const privateNames = isOwnedSection ? await loadPrivateInspectionNames(topicChoiceRows) : undefined
	return {
		...userTopicSection,
		topicChoices: topicChoiceRows.map(({ id, name }) => ({ id, name: privateNames?.get(id) ?? name })),
	}
}

// the trending order: viewers, then followers, then the newest shown finding, or the topic's creation time if it has
// none
function toTrendingOrder(): SQL[] {
	return [desc(topics.viewerCount), desc(topics.subscriberCount), desc(toMillisecondSortColumn(topicFeedUpdatedAt))]
}
