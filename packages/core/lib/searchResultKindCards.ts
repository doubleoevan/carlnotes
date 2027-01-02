// which cards a page shows for the kinds the search bar's Filters menu keeps under "Search for"

import type { SearchResultKind } from "@carlnotes/contracts/search"
import { type TopicKindFields, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { TOPIC_FEED_KINDS } from "@carlnotes/contracts/topics"

// which kinds of card section a page shows for the kept kinds
type ShownCardSections = {
	// topic cards, if any kind of Topic is kept
	isTopicCardsShown: boolean
	// film and podcast episode cards
	isPodcastEpisodeCardsShown: boolean
	isTopicPostCardsShown: boolean
}

/**
 * Returns which kinds of card section a page shows for the kept kinds.
 */
export function toShownCardSections(searchResultKinds: readonly SearchResultKind[]): ShownCardSections {
	return {
		isTopicCardsShown: TOPIC_FEED_KINDS.some((topicFeedKind) => searchResultKinds.includes(topicFeedKind)),
		isPodcastEpisodeCardsShown: searchResultKinds.includes("podcastEpisodes"),
		isTopicPostCardsShown: searchResultKinds.includes("topicPosts"),
	}
}

/**
 * Returns the topic cards whose kind is kept.
 */
export function toShownTopicCards<Topic extends TopicKindFields>(
	topics: readonly Topic[],
	searchResultKinds: readonly SearchResultKind[],
): Topic[] {
	return topics.filter((topic) => searchResultKinds.includes(toTopicKindDefinition(topic).topicFeedKind))
}

/**
 * Returns the kept kinds of Topic as the comma-separated text of a feed's query.
 * Returns undefined if every kind or no kind is kept.
 */
export function toTopicFeedKindsQuery(searchResultKinds: readonly SearchResultKind[]): string | undefined {
	const keptTopicFeedKinds = TOPIC_FEED_KINDS.filter((topicFeedKind) => searchResultKinds.includes(topicFeedKind))
	return keptTopicFeedKinds.length < TOPIC_FEED_KINDS.length ? keptTopicFeedKinds.join(",") || undefined : undefined
}
