// the profile page contract: the user, their topic table, and the teams they belong to
import { z } from "zod"
import { ownerTopic } from "./activity"
import { cardsPagePosition, cardsPageQuery, toCardsListPage } from "./cardPages"
import { podcastEpisodeCard, topicCard } from "./home"
import { topic } from "./profiles"
import { teamSummary } from "./teams"
import { topicPostCard } from "./topicPosts"

// Limit each section of featured profile cards to twelve items.
export const PROFILE_TOPIC_POST_LIMIT = 12
export const PROFILE_TOPIC_LIMIT = 12
export const PROFILE_TOPIC_VIDEO_LIMIT = 12
export const PROFILE_PODCAST_EPISODE_LIMIT = 12

// a topic's card on a profile, with whether the topic is public and whether the person owns it
const profileTopicCard = topicCard.extend({ isPublic: z.boolean(), isOwned: z.boolean() })

export type ProfileTopicCard = z.infer<typeof profileTopicCard>

// a podcast episode's card on a profile, with whether its topic is public and whether the person owns it
const profilePodcastEpisodeCard = podcastEpisodeCard.extend({ isTopicPublic: z.boolean(), isTopicOwned: z.boolean() })

export type ProfilePodcastEpisodeCard = z.infer<typeof profilePodcastEpisodeCard>

// a Topic Post's card on a profile, with whether its topic is public, which decides whether its author may feature it
const profileTopicPostCard = topicPostCard.extend({ isTopicPublic: z.boolean() })

export type ProfileTopicPostCard = z.infer<typeof profileTopicPostCard>

// the profile page payload
export const profileResponse = z.object({
	// the avatar's tint is seeded from the user id, so the id is included with the profile
	userId: z.string(),
	username: z.string(),
	// where the avatar comes from. oauth provider, uploaded by user, or generated username initials
	avatarSource: z.string(),
	avatarVersion: z.string().nullable(),
	joinedAt: z.string(),
	// distinct people, not summed rows. the same person subscribed to multiple Topics counts once here
	subscriberCount: z.number(),
	// the profile's viewers as last saved, which its viewer count line shows until its first poll a minute later. absent
	// from an api older than the field
	viewerCount: z.number().optional(),
	// whether the topics below include the user's private and invite ones, which only the owner and an admin view
	includesNonPublicTopics: z.boolean(),
	// whether the signed-in user has blocked this person. false for a visitor and on the user's own profile
	isBlocked: z.boolean(),
	// one page of the topic table's rows, oldest first, and which page it is with how many the whole table holds. the
	// position is absent from an api older than the field, whose rows were the whole table
	topics: z.array(topic),
	topicsPage: cardsPagePosition.optional(),
	// on the person's own profile, the table page's topics with the owner's columns, and null for anyone else
	ownTopics: z.array(ownerTopic).nullable().optional(),
	// the teams this user belongs to, as the teams summary rows them. their own profile lists them all
	teams: z.array(teamSummary),
	teamCount: z.number().int().nonnegative().optional(),
	nextCursor: z.string().nullable().optional(),
	// one page of the person's topics the user may open, as cards: the featured ones in their order, then the rest in
	// the home's trending order, with how many of the whole section are featured. each count below keeps the pinned
	// name, because the frozen api contract reads it
	profileTopics: z.array(profileTopicCard),
	pinnedTopicCount: z.number().int().nonnegative(),
	// which page profileTopics holds, and how many cards the whole section holds. absent from an api older than the
	// field, whose cards were the whole section
	profileTopicsPage: cardsPagePosition.optional(),
	// the published podcast episodes of those topics that have a ready film, as film cards: the featured films in their
	// order, then the most listened one of each other topic, with how many of the first are featured. the field's name
	// must not change, because the frozen api contract reads it
	profileTopicPodcastEpisodeVideos: z.array(profilePodcastEpisodeCard),
	pinnedTopicPodcastEpisodeVideoCount: z.number().int().nonnegative(),
	// the published podcast episodes of those topics, as cards: the featured ones in their order, then the most listened
	// one of each other topic, with how many of the first are featured
	profilePodcastEpisodes: z.array(profilePodcastEpisodeCard),
	pinnedPodcastEpisodeCount: z.number().int().nonnegative(),
	// one page of the published Topic Posts of the person that the user may read, as cards: the featured ones in their
	// order, then the rest newest first, with how many of the whole section are featured. the person reads every one,
	// and anyone else the posts of public topics alone
	profileTopicPosts: z.array(profileTopicPostCard),
	pinnedTopicPostCount: z.number().int().nonnegative(),
	// which page profileTopicPosts holds, and how many the whole section holds. absent from an api older than the field
	profileTopicPostsPage: cardsPagePosition.optional(),
})

export type ProfileResponse = z.infer<typeof profileResponse>

// one later page of a person's topic cards, and how many cards the whole section holds
export const profileTopicCardsPage = toCardsListPage("profileTopics", profileTopicCard)

export type ProfileTopicCardsPage = z.infer<typeof profileTopicCardsPage>

// one later page of a person's topic table, with the owner's columns on their own profile, and how many rows the whole
// table holds
export const profileTopicsPage = toCardsListPage("topics", topic).extend({ ownTopics: z.array(ownerTopic).nullable() })

export type ProfileTopicsPage = z.infer<typeof profileTopicsPage>

// which of a person's lists a page of rank choices reads, and the zero-based page
export const profileRankChoicesQuery = cardsPageQuery.extend({ section: z.enum(["topics", "posts"]) })

export type ProfileRankChoicesSection = z.infer<typeof profileRankChoicesQuery>["section"]

// one page of the topics or the Topic Posts that a person may feature on their own profile, the featured ones first in
// their order, and the next page, null at the end. a Topic Post names its topic
export const profileRankChoicesPage = z.object({
	rankChoices: z.array(
		z.object({ id: z.string(), name: z.string(), topicName: z.string().nullable(), isFeatured: z.boolean() }),
	),
	nextPage: z.number().int().nullable(),
})

export type ProfileRankChoicesPage = z.infer<typeof profileRankChoicesPage>

/**
 * Returns a profile page's title: the person's username, then Café.
 */
export function toProfilePageTitle(username: string): string {
	return `${username} Café`
}
