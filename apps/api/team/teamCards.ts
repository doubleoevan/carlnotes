// a team page's card sections: one page of its topic cards, the cards of its podcast episodes and Topic Videos, and one
// page of its Topic Post cards

import type { CardsPagePosition } from "@carlnotes/contracts/cardPages"
import type { PodcastEpisodeCard, TopicCard } from "@carlnotes/contracts/home"
import type { TopicPostCard } from "@carlnotes/contracts/topicPosts"
import type { SQL } from "drizzle-orm"
import { loadPodcastEpisodeCards, toPodcastEpisodeCardList, toTopicCards } from "../home/topicCards"
import { loadTeamTopicCardRowPage } from "../profileCards"
import { loadProfilePodcastEpisodeIds, loadProfileTopicVideoIds } from "../profilePodcastEpisodeSections"
import { loadProfileOrderTopicPostPage, toTopicPostCards } from "../topicPost/topicPostCards"

// the filter of the topics that a team's cards show, the reader, and the zero-based pages of the topic and Topic Post
// cards
type LoadTeamCardsOptions = {
	topicFilter: SQL | undefined
	userId: string | null
	topicCardsPage: number
	topicPostsPage: number
}

// the cards of a team's topic, podcast episode, Topic Video, and Topic Post sections, with the pages of the topic and
// Topic Post cards
type TeamCards = {
	topicCards: TopicCard[]
	topicCardsPage: CardsPagePosition
	podcastEpisodeCards: PodcastEpisodeCard[]
	topicVideoCards: PodcastEpisodeCard[]
	topicPostCards: TopicPostCard[]
	topicPostCardsPage: CardsPagePosition
}

/**
 * Loads the cards of a team's topic, podcast episode, Topic Video, and Topic Post sections from the team's topics that
 * the reader may open: one page of topic cards, the podcast episodes and Topic Videos of every one of those topics,
 * and one page of their published Topic Posts. The topics that their owners featured lead in their profile order, the
 * newer first where two owners featured at one position, and the rest follow in the home's trending order. The podcast
 * episodes and the Topic Videos follow the same rule, both read as cards at once. The Topic Posts that their authors
 * featured lead in their profile order, then the rest newest first.
 */
export async function loadTeamCards({
	topicFilter,
	userId,
	topicCardsPage,
	topicPostsPage,
}: LoadTeamCardsOptions): Promise<TeamCards> {
	// the page of topics, the ids of their podcast episodes and Topic Videos, and the page of their Topic Posts
	const [topicRowPage, profilePodcastEpisodeIds, profileTopicVideoIds, topicPostPage] = await Promise.all([
		loadTeamTopicCardRowPage(topicFilter, topicCardsPage),
		loadProfilePodcastEpisodeIds(topicFilter),
		loadProfileTopicVideoIds(topicFilter),
		loadProfileOrderTopicPostPage(topicFilter, topicPostsPage),
	])

	// the page's topic cards, beside one read of both sections' podcast episodes as cards, each podcast episode once
	const { podcastEpisodeIds } = profilePodcastEpisodeIds
	const topicVideoPodcastEpisodeIds = profileTopicVideoIds.podcastEpisodeIds
	const [topicCards, podcastEpisodeCards, topicPostCards] = await Promise.all([
		toTopicCards(topicRowPage.rows, userId),
		loadPodcastEpisodeCards([...new Set([...podcastEpisodeIds, ...topicVideoPodcastEpisodeIds])]),
		toTopicPostCards(topicPostPage.rows),
	])
	return {
		topicCards,
		topicCardsPage: topicRowPage.position,
		podcastEpisodeCards: toPodcastEpisodeCardList(podcastEpisodeCards, podcastEpisodeIds),
		topicVideoCards: toPodcastEpisodeCardList(podcastEpisodeCards, topicVideoPodcastEpisodeIds),
		topicPostCards,
		topicPostCardsPage: topicPostPage.position,
	}
}
