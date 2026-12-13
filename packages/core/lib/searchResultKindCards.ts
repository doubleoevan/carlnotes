// which cards a page shows for the kinds the search bar's Filters menu keeps under "Search for"

import type { TopicCard } from "@carlnotes/contracts/home"
import type { SearchResultKind } from "@carlnotes/contracts/search"
import { TOPIC_FEED_KINDS, type TopicFeedKind, toTopicFeedKind } from "@carlnotes/contracts/topics"

// which kinds of card section a page shows for the kept kinds
type ShownCardSections = {
	// topic cards, if either topics or inspections is kept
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
		isTopicCardsShown: searchResultKinds.includes("topics") || searchResultKinds.includes("inspections"),
		isPodcastEpisodeCardsShown: searchResultKinds.includes("podcastEpisodes"),
		isTopicPostCardsShown: searchResultKinds.includes("topicPosts"),
	}
}

/**
 * Returns the topic cards whose kind is kept: an inspection Topic under inspections, and any other topic under topics.
 */
export function toShownTopicCards<Topic extends Pick<TopicCard, "inspectionKind">>(
	topics: readonly Topic[],
	searchResultKinds: readonly SearchResultKind[],
): Topic[] {
	return topics.filter((topic) => searchResultKinds.includes(toTopicFeedKind(topic.inspectionKind)))
}

/**
 * Returns the one kind of topic a topic feed request keeps, or undefined while both kinds are kept or both left out.
 */
export function toKeptTopicFeedKind(searchResultKinds: readonly SearchResultKind[]): TopicFeedKind | undefined {
	const keptTopicFeedKinds = TOPIC_FEED_KINDS.filter((topicFeedKind) => searchResultKinds.includes(topicFeedKind))
	return keptTopicFeedKinds.length === 1 ? keptTopicFeedKinds[0] : undefined
}
