// a profile page's card sections, as both apps head them, under the profile payload's field names, the rows of the
// rank dialogs that feature items on them, and the server's pages of its Topic Post cards and topic tables

import {
	sendPodcastEpisodeProfileOrder,
	sendTopicPodcastEpisodeVideoProfileOrder,
} from "@carlnotes/client/podcastEpisodeClient"
import {
	fetchProfileTopicPostsPage,
	fetchProfileTopicsPage,
	sendProfileOrderBatch,
} from "@carlnotes/client/profileClient"
import { sendTopicProfileOrder } from "@carlnotes/client/topicClient"
import { sendTopicPostProfileOrder } from "@carlnotes/client/topicPostClient"
import type { OwnerTopic } from "@carlnotes/contracts/activity"
import { toHomePodcastEpisodeLabel } from "@carlnotes/contracts/podcast"
import {
	PROFILE_PODCAST_EPISODE_LIMIT,
	PROFILE_TOPIC_LIMIT,
	PROFILE_TOPIC_POST_LIMIT,
	PROFILE_TOPIC_VIDEO_LIMIT,
	type ProfilePodcastEpisodeCard,
	type ProfileRankChoicesPage,
	type ProfileRankChoicesSection,
	type ProfileResponse,
	type ProfileTopicCard,
	type ProfileTopicPostCard,
	type ProfileTopicsPage,
} from "@carlnotes/contracts/profilePage"
import type { ProfileAudience, Topic } from "@carlnotes/contracts/profiles"
import { toDotSeparatedText } from "@carlnotes/contracts/text"
import type { TopicPostCard } from "@carlnotes/contracts/topicPosts"
import { type ServerCardPages, toServerCardPages } from "../hooks/useServerPagedCards"
import {
	type CardSection,
	PODCAST_EPISODE_CARD_SECTION,
	TOPIC_CARD_SECTION,
	TOPIC_POST_CARD_SECTION,
	TOPIC_POSTS_PAGE_SEARCH_KEY,
	TOPIC_VIDEO_CARD_SECTION,
	toCardsPageRows,
} from "./cardSections"
import {
	type FeaturedOrderMove,
	PROFILE_RANK_OPTION_LABELS,
	type RankedItem,
	type RankedNoun,
	sendRankMoves,
	toTopicPostRankedItem,
} from "./rankDialog"

// the person's topics, featured first, their films, featured first, right before their podcast episodes, featured first,
// and every one of their published Topic Posts, featured first
export const PROFILE_SECTIONS = {
	profileTopics: { value: "profile-topics", title: PROFILE_RANK_OPTION_LABELS.topics, ...TOPIC_CARD_SECTION },
	profileTopicPodcastEpisodeVideos: {
		value: "profile-topic-videos",
		title: PROFILE_RANK_OPTION_LABELS.films,
		...TOPIC_VIDEO_CARD_SECTION,
	},
	profilePodcastEpisodes: {
		value: "profile-podcast-episodes",
		title: PROFILE_RANK_OPTION_LABELS.podcasts,
		...PODCAST_EPISODE_CARD_SECTION,
	},
	profileTopicPosts: {
		value: "profile-order-topic-posts",
		title: PROFILE_RANK_OPTION_LABELS.posts,
		pageSearchKey: TOPIC_POSTS_PAGE_SEARCH_KEY,
		...TOPIC_POST_CARD_SECTION,
	},
} satisfies {
	profileTopics: CardSection<ProfileTopicCard>
	profileTopicPodcastEpisodeVideos: CardSection<ProfilePodcastEpisodeCard>
	profilePodcastEpisodes: CardSection<ProfilePodcastEpisodeCard>
	profileTopicPosts: CardSection<ProfileTopicPostCard>
}

// the values of the profile's card sections, which start open
export const PROFILE_SECTION_VALUES = Object.values(PROFILE_SECTIONS).map((profileSection) => profileSection.value)

// the rows of a profile's rank dialog: the featured ones in their order, and every one its person may feature
export type ProfileRankItems = { featuredItems: RankedItem[]; candidateItems: RankedItem[]; limit?: number }

// the profile fields that hold the topic cards and how many of the first are featured
type ProfileTopicCards = Pick<ProfileResponse, "profileTopics" | "pinnedTopicCount">

// the profile fields that hold the film cards and how many of the first are featured
type ProfileTopicVideoCards = Pick<
	ProfileResponse,
	"profileTopicPodcastEpisodeVideos" | "pinnedTopicPodcastEpisodeVideoCount"
>

// the profile fields that hold the podcast episode cards and how many of the first are featured
type ProfilePodcastEpisodeCards = Pick<ProfileResponse, "profilePodcastEpisodes" | "pinnedPodcastEpisodeCount">

/**
 * Returns the rows of the rank dialog for a profile's topics: the featured topics, which lead the cards, and every
 * public topic the person owns, which is what they may feature.
 */
export function toProfileTopicRankItems({ profileTopics, pinnedTopicCount }: ProfileTopicCards): ProfileRankItems {
	const rankedItems = profileTopics.map((profileTopic) => ({ id: profileTopic.id, label: profileTopic.name }))
	return {
		featuredItems: rankedItems.slice(0, pinnedTopicCount),
		candidateItems: rankedItems.filter((_rankedItem, index) => {
			const profileTopic = profileTopics[index]
			return profileTopic?.isPublic && profileTopic.isOwned
		}),
	}
}

/**
 * Returns the rows of the rank dialog for a profile's podcast episodes: the featured ones, which lead the cards, and
 * every one of a public topic the person owns, each named by its title and its topic.
 */
export function toProfilePodcastEpisodeRankItems({
	profilePodcastEpisodes,
	pinnedPodcastEpisodeCount,
}: ProfilePodcastEpisodeCards): ProfileRankItems {
	return toPodcastEpisodeCardRankItems(profilePodcastEpisodes, pinnedPodcastEpisodeCount)
}

// the rows of the rank dialog for podcast episode cards or film cards, whose first cards are the featured ones
function toPodcastEpisodeCardRankItems(
	profilePodcastEpisodeCards: ProfilePodcastEpisodeCard[],
	featuredCount: number,
): ProfileRankItems {
	const rankedItems = profilePodcastEpisodeCards.map(({ podcastEpisode, topic }) => ({
		id: podcastEpisode.id,
		label: toHomePodcastEpisodeLabel({ title: podcastEpisode.title ?? topic.name, topicName: topic.name }),
	}))
	return {
		featuredItems: rankedItems.slice(0, featuredCount),
		candidateItems: rankedItems.filter((_rankedItem, index) => {
			const profilePodcastEpisodeCard = profilePodcastEpisodeCards[index]
			return profilePodcastEpisodeCard?.isTopicPublic && profilePodcastEpisodeCard.isTopicOwned
		}),
	}
}

// the profile fields that hold the Topic Post cards and how many of the first are featured
type ProfileTopicPostCards = Pick<ProfileResponse, "profileTopicPosts" | "pinnedTopicPostCount">

/**
 * Returns the rows of the rank dialog for a profile's Topic Posts: the featured ones, which lead the cards, and every
 * published one of a public topic, each named by its title and its topic.
 */
export function toProfileTopicPostRankItems({
	profileTopicPosts,
	pinnedTopicPostCount,
}: ProfileTopicPostCards): ProfileRankItems {
	return {
		featuredItems: profileTopicPosts.slice(0, pinnedTopicPostCount).map(toTopicPostRankedItem),
		candidateItems: profileTopicPosts.filter((topicPost) => topicPost.isTopicPublic).map(toTopicPostRankedItem),
	}
}

/**
 * Returns which list a rank dialog reads its choices from a page at a time: the person's topics or Topic Posts, unless
 * the profile given holds the whole section, and none for the films and podcast episodes, which a profile always holds
 * whole.
 */
export function toRankChoicesSection(
	rankedNoun: RankedNoun,
	profile: ProfileResponse | undefined,
): ProfileRankChoicesSection | null {
	if (rankedNoun === "films" || rankedNoun === "podcasts") {
		return null
	}

	// a section is whole if its first page holds every card of it
	const [profileCards, cardsPosition] =
		rankedNoun === "topics"
			? [profile?.profileTopics, profile?.profileTopicsPage]
			: [profile?.profileTopicPosts, profile?.profileTopicPostsPage]
	return profileCards && (!cardsPosition || cardsPosition.totalCount <= profileCards.length) ? null : rankedNoun
}

/**
 * Returns the rows of the rank dialog from the pages of choices read so far, each choice once.
 */
export function toRankChoiceItems(
	section: ProfileRankChoicesSection,
	rankChoicesPages: ProfileRankChoicesPage[],
): ProfileRankItems {
	const rankChoices = rankChoicesPages.flatMap((rankChoicesPage) => rankChoicesPage.rankChoices)
	const rankChoiceById = new Map(rankChoices.map((rankChoice) => [rankChoice.id, rankChoice]))
	const toRankedItem = ({ id, name, topicName }: (typeof rankChoices)[number]): RankedItem => ({
		id,
		label: toDotSeparatedText([name, topicName]),
	})
	return {
		featuredItems: [...rankChoiceById.values()].filter((rankChoice) => rankChoice.isFeatured).map(toRankedItem),
		candidateItems: [...rankChoiceById.values()].map(toRankedItem),
		limit: section === "topics" ? PROFILE_TOPIC_LIMIT : PROFILE_TOPIC_POST_LIMIT,
	}
}

/**
 * Returns the server's pages of a profile's Topic Post cards, or undefined if the profile holds them whole. A later page
 * is read for the audience the page shows to.
 */
export function toProfileTopicPostCardPages(
	profile: Pick<ProfileResponse, "userId" | "profileTopicPosts" | "profileTopicPostsPage">,
	audience: ProfileAudience | undefined,
): ServerCardPages<TopicPostCard> | undefined {
	const { userId } = profile
	return toServerCardPages({
		queryKey: ["profile-topic-posts", userId, audience ?? null],
		rows: profile.profileTopicPosts,
		position: profile.profileTopicPostsPage,
		fetchPage: (page) => fetchProfileTopicPostsPage(userId, page, audience).then(toCardsPageRows("topicPosts")),
	})
}

/**
 * Returns the server's pages of a profile's topics table, or undefined if the profile holds every topic.
 */
export function toProfileTopicTablePages(
	profile: Pick<ProfileResponse, "userId" | "topics" | "topicsPage">,
): ServerCardPages<Topic> | undefined {
	return toProfileTablePages({
		profile,
		rows: profile.topics,
		toPageRows: (profileTopicsPage) => profileTopicsPage.topics,
	})
}

/**
 * Returns the server's pages of the owner's topics table on the person's own profile, or undefined if the profile holds
 * every topic.
 */
export function toProfileOwnTopicTablePages(
	profile: Pick<ProfileResponse, "userId" | "topicsPage">,
	ownTopics: OwnerTopic[],
): ServerCardPages<OwnerTopic> | undefined {
	return toProfileTablePages({
		profile,
		rows: ownTopics,
		toPageRows: (profileTopicsPage) => profileTopicsPage.ownTopics ?? [],
	})
}

// the server's pages of one of a profile's topic tables, whose page read rows are the rows given, or undefined if the
// profile holds every topic
function toProfileTablePages<Row>({
	profile: { userId, topicsPage },
	rows,
	toPageRows,
}: {
	profile: Pick<ProfileResponse, "userId" | "topicsPage">
	rows: Row[]
	toPageRows: (profileTopicsPage: ProfileTopicsPage) => Row[]
}): ServerCardPages<Row> | undefined {
	// the table's pages, each later page read from the server
	return toServerCardPages({
		queryKey: ["profile-topics", userId],
		rows,
		position: topicsPage,
		fetchPage: (page) =>
			fetchProfileTopicsPage(userId, page).then((profileTopicsPage) => ({
				rows: toPageRows(profileTopicsPage),
				totalCount: profileTopicsPage.totalCount,
			})),
	})
}

// the client write that sets a profile order, for what each rank dialog ranks
const PROFILE_ORDER_SENDS: Record<RankedNoun, (id: string, position: number) => Promise<void>> = {
	topics: sendTopicProfileOrder,
	films: sendTopicPodcastEpisodeVideoProfileOrder,
	podcasts: sendPodcastEpisodeProfileOrder,
	posts: sendTopicPostProfileOrder,
}

/**
 * Sends the requested positions in order, stopping at the first rejection.
 */
export async function sendProfileOrderMoves(
	rankedNoun: RankedNoun,
	featuredOrderMoves: FeaturedOrderMove[],
): Promise<void> {
	await sendRankMoves(featuredOrderMoves, PROFILE_ORDER_SENDS[rankedNoun], (moves) =>
		sendProfileOrderBatch({ section: rankedNoun, moves }),
	)
}

// the profile fields that every rank dialog's rows come from
type ProfileRankCards = ProfileTopicCards & ProfileTopicVideoCards & ProfilePodcastEpisodeCards & ProfileTopicPostCards

/**
 * Returns the rows and the limit of a profile's rank dialog for the topics, the films, the podcast episodes, or the
 * Topic Posts.
 */
export function toProfileRankDialogItems(rankedNoun: RankedNoun, profile: ProfileRankCards): ProfileRankItems {
	// the topics, or the films, which are named as their podcast episodes are
	if (rankedNoun === "topics") {
		return { ...toProfileTopicRankItems(profile), limit: PROFILE_TOPIC_LIMIT }
	}
	if (rankedNoun === "films") {
		const { profileTopicPodcastEpisodeVideos, pinnedTopicPodcastEpisodeVideoCount } = profile
		return {
			...toPodcastEpisodeCardRankItems(profileTopicPodcastEpisodeVideos, pinnedTopicPodcastEpisodeVideoCount),
			limit: PROFILE_TOPIC_VIDEO_LIMIT,
		}
	}

	// the podcast episodes, or the Topic Posts
	return rankedNoun === "podcasts"
		? { ...toProfilePodcastEpisodeRankItems(profile), limit: PROFILE_PODCAST_EPISODE_LIMIT }
		: { ...toProfileTopicPostRankItems(profile), limit: PROFILE_TOPIC_POST_LIMIT }
}

// what a profile's action menu offers its person to feature, in the card sections' order
const PROFILE_RANKED_NOUNS: RankedNoun[] = ["topics", "films", "podcasts", "posts"]

/**
 * Returns what a profile's action menu offers to feature: each kind for the person on their own profile, in the card
 * sections' order, and none for anyone else.
 */
export function toProfileRankedNouns(isOwnProfile: boolean): RankedNoun[] {
	return isOwnProfile ? PROFILE_RANKED_NOUNS : []
}
