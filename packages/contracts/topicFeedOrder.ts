import type { TagMatchMode } from "./findings"

// the fields the trending order reads from a topic
export type TrendingTopic = { id: string; viewerCount: number; subscriberCount: number; feedUpdatedAt: string }

/**
 * Orders topics for trending by viewer count, subscriber count, latest feed update and id.
 */
export function toTrendingTopics<Topic extends TrendingTopic>(topics: Topic[]): Topic[] {
	return [...topics].sort(
		(first, second) =>
			second.viewerCount - first.viewerCount ||
			second.subscriberCount - first.subscriberCount ||
			new Date(second.feedUpdatedAt).getTime() - new Date(first.feedUpdatedAt).getTime() ||
			first.id.localeCompare(second.id),
	)
}

type MatchesTagFiltersOptions = { topicTags: string[]; tagFilters: string[]; tagMatchMode: TagMatchMode }
/**
 * Tests a topic's tags against the selected match mode.
 */
export function matchesTagFilters({ topicTags, tagFilters, tagMatchMode }: MatchesTagFiltersOptions): boolean {
	if (tagMatchMode === "off" || tagFilters.length === 0) {
		return true
	}

	// count the matches for any, all, or exclusion
	const matchedTagCount = tagFilters.filter((tag) => topicTags.includes(tag)).length
	if (tagMatchMode === "any") {
		return matchedTagCount > 0
	}

	// all needs every tag, and exclusion needs none
	if (tagMatchMode === "all") {
		return matchedTagCount === tagFilters.length
	}
	return matchedTagCount === 0
}
