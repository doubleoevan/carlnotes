// which cards a page shows for the kinds the search bar's Filters menu keeps under "Search for"

import type { TopicCard } from "@carlnotes/contracts/home"
import type { SearchResultKind } from "@carlnotes/contracts/search"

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
	return topics.filter((topic) => searchResultKinds.includes(topic.inspectionKind ? "inspections" : "topics"))
}
