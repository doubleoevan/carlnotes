// profiles and teams share the order of their topic cards: a profile's card sections, a page of a profile's topic table
// and of a team's topic cards, a profile's Topic Post cards, and the topics of a person's cards and table

import { CARDS_PAGE_SIZE, type CardsPagePosition, TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type {
	ProfilePodcastEpisodeCard,
	ProfileRankChoicesPage,
	ProfileResponse,
	ProfileTopicCard,
	ProfileTopicPostCard,
	profileRankChoicesQuery,
} from "@carlnotes/contracts/profilePage"
import { db, isPublicAndShown } from "@carlnotes/db"
import { isNotExplainerTopicPost } from "@carlnotes/db/contentFilters"
import { toMemberTeamIdsQuery, toTeamTopicFilter } from "@carlnotes/db/memberTeamTopics"
import { type ProfileReadAccess, toAdminReadFilter, toOwnTopicFilter } from "@carlnotes/db/profileReadAccess"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { scanTopicFilter } from "@carlnotes/db/topicKindFilters"
import { toReadableTopicFilter } from "@carlnotes/db/topicViewAccess"
import { and, asc, desc, eq, isNotNull, or, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import type { z } from "zod"
import { loadPodcastEpisodeCards, toPodcastEpisodeCardList, toTopicCards } from "./home/topicCards"
import {
	loadProfilePodcastEpisodeIds,
	loadProfileTopicVideoIds,
	toFeaturePosition,
} from "./profilePodcastEpisodeSections"
import { loadProfileOrderTopicPostPage, PROFILE_TOPIC_POST_ORDER, toTopicPostCards } from "./topicPost/topicPostCards"
import { loadTopicRowPage, type TopicRowPage, toEitherTopicFilter } from "./topicRowPages"

// how many topics or Topic Posts one page of a person's rank choices holds
const PROFILE_RANK_CHOICES_PAGE_SIZE = 50

// whose profile it is, and who reads it
type ProfileTopicFilterOptions = { profileUserId: string; profileReadAccess: ProfileReadAccess }

// the filter of the topics that the profile's cards show, whose profile it is, the reader, and the zero-based page of
// the topic cards
type LoadProfileCardsOptions = {
	topicFilter: SQL | undefined
	profileUserId: string
	userId: string | null
	topicCardsPage: number
}

// the cards of a profile's topic, Topic Video, and podcast episode sections, each with how many of the section are
// featured, and the page of topic cards
type ProfileCards = Pick<
	ProfileResponse,
	// the topic cards
	| "profileTopics"
	| "pinnedTopicCount"
	| "profileTopicsPage"
	// the film and podcast episode cards
	| "profileTopicPodcastEpisodeVideos"
	| "pinnedTopicPodcastEpisodeVideoCount"
	| "profilePodcastEpisodes"
	| "pinnedPodcastEpisodeCount"
>

/**
 * Loads the cards of a profile's topic, Topic Video, and podcast episode sections for the user or a visitor, from the
 * person's topics that the reader sees, in the profile's order: one page of topic cards, and the films and podcast
 * episodes of every one of those topics.
 */
export async function loadProfileCards({
	topicFilter,
	profileUserId,
	userId,
	topicCardsPage,
}: LoadProfileCardsOptions): Promise<ProfileCards> {
	// the page of topics, and the ids of the podcast episodes and Topic Videos of every topic, read together. only the
	// person's own featured items lead
	const [topicRowPage, profilePodcastEpisodeIds, profileTopicVideoIds] = await Promise.all([
		loadProfileTopicCardRowPage({ topicFilter, profileUserId, page: topicCardsPage }),
		loadProfilePodcastEpisodeIds(topicFilter, profileUserId),
		loadProfileTopicVideoIds(topicFilter, profileUserId),
	])

	// the page's cards, and one read of the cards of both sections' podcast episodes, each podcast episode once
	const sectionPodcastEpisodeIds = [
		...profileTopicVideoIds.podcastEpisodeIds,
		...profilePodcastEpisodeIds.podcastEpisodeIds,
	]
	const { rows: topicRows, position: topicCardsPagePosition, featuredCount } = topicRowPage
	const [profileTopicCards, podcastEpisodeCards] = await Promise.all([
		toProfileTopicCards({ topicRows, profileUserId, userId }),
		loadPodcastEpisodeCards([...new Set(sectionPodcastEpisodeIds)]),
	])

	// each section's cards in its ids' order, each with whether its topic is public and whether the person owns it
	const sectionTopicById = new Map([
		...profileTopicVideoIds.sectionTopicById,
		...profilePodcastEpisodeIds.sectionTopicById,
	])
	const toProfilePodcastEpisodeCards = (podcastEpisodeIds: string[]): ProfilePodcastEpisodeCard[] =>
		toPodcastEpisodeCardList(podcastEpisodeCards, podcastEpisodeIds).map((podcastEpisodeCard) => {
			const sectionTopic = sectionTopicById.get(podcastEpisodeCard.topic.id)
			return {
				...podcastEpisodeCard,
				isTopicPublic: sectionTopic?.isTopicPublic ?? false,
				isTopicOwned: sectionTopic?.topicOwnerId === profileUserId,
			}
		})

	// the topic cards, then the film and podcast episode cards
	return {
		profileTopics: profileTopicCards,
		pinnedTopicCount: featuredCount,
		profileTopicsPage: topicCardsPagePosition,
		// the Topic Video cards, right before the podcast episode cards
		profileTopicPodcastEpisodeVideos: toProfilePodcastEpisodeCards(profileTopicVideoIds.podcastEpisodeIds),
		pinnedTopicPodcastEpisodeVideoCount: profileTopicVideoIds.pinnedTopicPodcastEpisodeVideoCount,
		profilePodcastEpisodes: toProfilePodcastEpisodeCards(profilePodcastEpisodeIds.podcastEpisodeIds),
		pinnedPodcastEpisodeCount: profilePodcastEpisodeIds.pinnedPodcastEpisodeCount,
	}
}

// the topic rows of a profile's cards, whose profile it is, and the reader, null for a visitor
type ToProfileTopicCardsOptions = { topicRows: TopicRowPage["rows"]; profileUserId: string; userId: string | null }

/**
 * Returns the topic rows as a profile's topic cards for the reader, each with whether its topic is public and whether
 * the person owns it.
 */
export async function toProfileTopicCards({
	topicRows,
	profileUserId,
	userId,
}: ToProfileTopicCardsOptions): Promise<ProfileTopicCard[]> {
	// each card with its own row's visibility and owner
	const topicCards = await toTopicCards(topicRows, userId)
	const topicRowById = new Map(topicRows.map((topicRow) => [topicRow.id, topicRow]))
	return topicCards.map((topicCard) => ({
		...topicCard,
		isPublic: topicRowById.get(topicCard.id)?.visibility === "public",
		isOwned: topicRowById.get(topicCard.id)?.ownerId === profileUserId,
	}))
}

// the filter of the profile's card topics, whose profile it is, and the zero-based page of topic cards
type LoadProfileTopicCardRowPageOptions = { topicFilter: SQL | undefined; profileUserId: string; page: number }

/**
 * Loads one zero-based page of the topics of a profile's cards in the profile's order, with where the page sits and how
 * many of every one of those topics the person featured. Only the person's own topics keep their featured position.
 */
export function loadProfileTopicCardRowPage({
	topicFilter,
	profileUserId,
	page,
}: LoadProfileTopicCardRowPageOptions): Promise<TopicRowPage> {
	const ownFeaturePosition = toFeaturePosition(topics.profileOrder, profileUserId)
	return loadTopicRowPage({
		topicFilter,
		order: toProfileTopicOrder(ownFeaturePosition),
		page,
		pageSize: CARDS_PAGE_SIZE,
		featurePosition: ownFeaturePosition,
	})
}

/**
 * Loads one zero-based page of what a person may feature on their own profile, in the profile's order: the public
 * topics they own, or their published Topic Posts of public topics.
 */
export async function loadProfileRankChoicesPage(
	profileUserId: string,
	{ section, page }: z.infer<typeof profileRankChoicesQuery>,
): Promise<ProfileRankChoicesPage> {
	const rankChoiceRows = await (section === "topics"
		? toTopicRankChoicesQuery(profileUserId)
		: toTopicPostRankChoicesQuery(profileUserId)
	)
		.limit(PROFILE_RANK_CHOICES_PAGE_SIZE + 1)
		.offset(page * PROFILE_RANK_CHOICES_PAGE_SIZE)

	// one row past the page tells whether another page follows
	return {
		rankChoices: rankChoiceRows.slice(0, PROFILE_RANK_CHOICES_PAGE_SIZE),
		nextPage: rankChoiceRows.length > PROFILE_RANK_CHOICES_PAGE_SIZE ? page + 1 : null,
	}
}

// the public topics of a person's cards that they own, in the profile's order
function toTopicRankChoicesQuery(profileUserId: string) {
	const cardTopicFilter = toProfileCardTopicFilter({ profileUserId, profileReadAccess: "person" })
	return db
		.select({
			id: topics.id,
			name: topics.name,
			topicName: sql<string | null>`null`,
			isFeatured: isNotNull(topics.profileOrder).mapWith(Boolean),
		})
		.from(topics)
		.where(and(cardTopicFilter, eq(topics.ownerId, profileUserId), eq(topics.visibility, "public")))
		.orderBy(...toOwnProfileTopicOrder(profileUserId))
		.$dynamic()
}

// a person's published Topic Posts of public topics, in the profile's order
function toTopicPostRankChoicesQuery(authorUserId: string) {
	return db
		.select({
			id: topicPosts.id,
			name: topicPosts.title,
			topicName: sql<string | null>`${topics.name}`,
			isFeatured: isNotNull(topicPosts.profileOrder).mapWith(Boolean),
		})
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(
			and(
				eq(topicPosts.authorUserId, authorUserId),
				isNotNull(topicPosts.publishedAt),
				eq(topics.visibility, "public"),
				isNotExplainerTopicPost,
			),
		)
		.orderBy(...PROFILE_TOPIC_POST_ORDER)
		.$dynamic()
}

/**
 * Loads one zero-based page of a profile's topic table, oldest first, with where the page sits.
 */
export function loadProfileTopicTableRowPage(topicFilter: SQL | undefined, page: number): Promise<TopicRowPage> {
	return loadTopicRowPage({ topicFilter, order: [asc(topics.createdAt)], page, pageSize: TOPIC_TABLE_PAGE_SIZE })
}

/**
 * Loads one zero-based page of the topics of a team's cards in their profile order: each owner's featured topics first
 * by position, the newer first at one position, then the rest most viewed, then most followed, then newest.
 */
export function loadTeamTopicCardRowPage(topicFilter: SQL | undefined, page: number): Promise<TopicRowPage> {
	return loadTopicRowPage({
		topicFilter,
		order: toProfileTopicOrder(sql`${topics.profileOrder}`),
		page,
		pageSize: CARDS_PAGE_SIZE,
	})
}

// one page of the Topic Post cards of a profile, with how many of them all are featured
type ProfileTopicPostCards = {
	profileTopicPosts: ProfileTopicPostCard[]
	pinnedTopicPostCount: number
	profileTopicPostsPage: CardsPagePosition
}

/**
 * Loads one zero-based page of the cards of a person's published Topic Posts: the featured ones in their order, then
 * the rest newest first, with how many of them all are featured. The author's pages leave out a Topic Post on an
 * inspection that the author can't open any more. Other readers see Topic Posts from public topics.
 */
export async function loadProfileTopicPostCards(
	authorUserId: string,
	isAuthor: boolean,
	topicPostsPage = 0,
): Promise<ProfileTopicPostCards> {
	const {
		rows: topicPostRows,
		position,
		featuredCount,
	} = await loadProfileOrderTopicPostPage(
		and(
			eq(topicPosts.authorUserId, authorUserId),
			isAuthor ? or(scanTopicFilter, toReadableTopicFilter(authorUserId)) : eq(topics.visibility, "public"),
		),
		topicPostsPage,
	)
	const topicPostCards = await toTopicPostCards(topicPostRows)

	// each card with whether its topic is public, and how many of the rows are featured
	return {
		profileTopicPosts: topicPostCards.map((topicPostCard, index) => ({
			...topicPostCard,
			isTopicPublic: topicPostRows[index]?.topic.visibility === "public",
		})),
		pinnedTopicPostCount: featuredCount,
		profileTopicPostsPage: position,
	}
}

// the profile order of topics by a featured position: the featured ones by their position, the newest first among those at
// one position, then the home's trending order, most viewed, then most followed, then newest
function toProfileTopicOrder(featurePosition: SQL | AnyPgColumn): SQL[] {
	return [
		sql`${featurePosition} is null`,
		sql`${featurePosition} asc`,
		sql`case when ${featurePosition} is null then ${topics.viewerCount} end desc`,
		sql`case when ${featurePosition} is null then ${topics.subscriberCount} end desc`,
		desc(topics.createdAt),
	]
}

// the profile order of every topic of a person's cards, where only the person's own featured positions count, with the
// topic id breaking ties
function toOwnProfileTopicOrder(profileUserId: string): SQL[] {
	return [...toProfileTopicOrder(toFeaturePosition(topics.profileOrder, profileUserId)), asc(topics.id)]
}

/**
 * Returns the filter of the topics of a person's card sections: the topics they own, and the topics held by the teams
 * they lead. A reader who sees only public topics gets the shown public ones alone, as every public list does, and a
 * team's only if the team is public and shows the person's membership. A private topic another member owns stays out
 * until its Personal sources text is converted. An admin finds no inspection that isn't public.
 */
export function toProfileCardTopicFilter({
	profileUserId,
	profileReadAccess,
}: ProfileTopicFilterOptions): SQL | undefined {
	// the person's own topics and their led teams' topics as one list of ids
	const isPublicOnly = profileReadAccess === "public"
	const ledTeamIds = toMemberTeamIdsQuery({ profileUserId, isLeaderOnly: true, isPublicOnly })
	const ownOrTeamTopicFilter = toEitherTopicFilter({
		topicFilter: toOwnTopicFilter(profileUserId, profileReadAccess),
		otherTopicFilter: toTeamTopicFilter({ teamIds: ledTeamIds, isPublicOnly }),
	})
	return and(ownOrTeamTopicFilter, isPublicOnly ? isPublicAndShown : toAdminReadFilter(profileReadAccess))
}

/**
 * Returns the filter of the topics of the All Topics table on the person's own profile: every topic they own, and
 * every topic held by a team they are an active member of, at every visibility, each once. A private topic another
 * member owns stays out until its Personal sources text is converted.
 */
export function toProfileTableTopicFilter(profileUserId: string): SQL | undefined {
	// the person's own topics and their teams' topics as one list of ids
	const memberTeamIds = toMemberTeamIdsQuery({ profileUserId, isLeaderOnly: false, isPublicOnly: false })
	return toEitherTopicFilter({
		topicFilter: eq(topics.ownerId, profileUserId),
		otherTopicFilter: toTeamTopicFilter({ teamIds: memberTeamIds, isPublicOnly: false }),
	})
}

/**
 * Loads every topic of a person's card sections in their profile's order, for a check that reads the whole list. The
 * person's own featured items lead in their order, then the home's trending order, most viewed, then most followed,
 * then newest.
 */
export function loadProfileTopicRows(options: ProfileTopicFilterOptions): Promise<(typeof topics.$inferSelect)[]> {
	return db
		.select()
		.from(topics)
		.where(toProfileCardTopicFilter(options))
		.orderBy(...toOwnProfileTopicOrder(options.profileUserId))
}
