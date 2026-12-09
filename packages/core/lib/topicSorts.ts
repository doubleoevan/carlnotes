// what order a section's topics read in under the trending sort

import type { TopicFindingSort } from "@carlnotes/contracts/findings"
import { type TrendingTopic, toTrendingTopics } from "@carlnotes/contracts/topicFeedOrder"
import type { TopicSectionKey } from "@carlnotes/contracts/topics"

export { toTrendingTopics }
/**
 * Orders a homepage section's topics for the sort mode. Trending reorders every section but Home topics, whose order an
 * admin sets, and relevant and newest keep the order the topics were delivered in.
 */
export function toSortedSectionTopics<Topic extends TrendingTopic>(
	sectionKey: TopicSectionKey,
	topics: Topic[],
	sort: TopicFindingSort,
): Topic[] {
	return sort === "trending" && sectionKey !== "home" ? toTrendingTopics(topics) : topics
}
