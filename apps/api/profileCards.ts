import type { CardsPagePosition } from "@carlnotes/contracts/cardPages"
// profiles and teams share the order of their topic, Topic Video, podcast episode, and Topic Post cards

import type { PodcastEpisodeCard, TopicCard } from "@carlnotes/contracts/home"
import type {
	ProfilePodcastEpisodeCard,
	ProfileTopicCard,
	ProfileTopicPostCard,
} from "@carlnotes/contracts/profilePage"
import type { TopicPostCard } from "@carlnotes/contracts/topicPosts"
import { db, isPublicAndShown } from "@carlnotes/db"
import { toMemberTeamIdsQuery, toTeamTopicFilter } from "@carlnotes/db/memberTeamTopics"
import { type ProfileReadAccess, toOwnTopicFilter } from "@carlnotes/db/profileReadAccess"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, desc, eq, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { isReadyTopicVideoOfPodcastEpisode } from "./home/homeCardIds"
import { loadPodcastEpisodeCards, toPodcastEpisodeCardList, toTopicCards } from "./home/topicCards"
import { loadProfileOrderTopicPostPage, PROFILE_TOPIC_POST_ORDER, toTopicPostCards } from "./topicPost/topicPostCards"

// how many published podcast episodes each section considers
const PODCAST_EPISODE_CANDIDATE_LIMIT = 500

// fill small Topic Video and podcast sections without dropping a featured pick or a topic's only card
const PROFILE_SECTION_TARGET_CARD_COUNT = 12

// whose profile it is, and who reads it
type LoadProfileTopicRowsOptions = { profileUserId: string; profileReadAccess: ProfileReadAccess }

// the topics that the profile's cards show, in the profile's order, whose profile it is, and who reads them
type LoadProfileCardsOptions = {
	topicRows: (typeof topics.$inferSelect)[]
	profileUserId: string
	userId: string | null
}

// the cards of a profile's topic, Topic Video, and podcast episode sections, each with how many of its first cards are featured
type ProfileCards = {
	profileTopics: ProfileTopicCard[]
	pinnedTopicCount: number
	profileTopicPodcastEpisodeVideos: ProfilePodcastEpisodeCard[]
	pinnedTopicPodcastEpisodeVideoCount: number
	profilePodcastEpisodes: ProfilePodcastEpisodeCard[]
	pinnedPodcastEpisodeCount: number
}

/**
 * Loads the cards of a profile's topic, Topic Video, and podcast episode sections for the user or a visitor, from the
 * person's topics that the reader sees, in the profile's order.
 */
export async function loadProfileCards({
	topicRows,
	profileUserId,
	userId,
}: LoadProfileCardsOptions): Promise<ProfileCards> {
	// the ids of the topics' podcast episodes and of their Topic Videos that the sections show, read together. only the
	// person's own featured items lead
	const topicIds = topicRows.map((topicRow) => topicRow.id)
	const [profilePodcastEpisodeIds, profileTopicVideoIds] = await Promise.all([
		loadProfilePodcastEpisodeIds(topicIds, profileUserId),
		loadProfileTopicVideoIds(topicIds, profileUserId),
	])

	// the topics' cards, beside one read of the cards of both sections' podcast episodes, each podcast episode once
	const sectionPodcastEpisodeIds = [
		...profileTopicVideoIds.podcastEpisodeIds,
		...profilePodcastEpisodeIds.podcastEpisodeIds,
	]
	const [topicCards, podcastEpisodeCards] = await Promise.all([
		toTopicCards(topicRows, userId),
		loadPodcastEpisodeCards([...new Set(sectionPodcastEpisodeIds)]),
	])

	// each section's cards in its ids' order, each with whether its topic is public and whether the person owns it
	const publicTopicIds = new Set(
		topicRows.filter((topicRow) => topicRow.visibility === "public").map((topicRow) => topicRow.id),
	)
	const ownedTopicIds = new Set(
		topicRows.filter((topicRow) => topicRow.ownerId === profileUserId).map((topicRow) => topicRow.id),
	)
	const toProfilePodcastEpisodeCards = (podcastEpisodeIds: string[]): ProfilePodcastEpisodeCard[] =>
		toPodcastEpisodeCardList(podcastEpisodeCards, podcastEpisodeIds).map((podcastEpisodeCard) => ({
			...podcastEpisodeCard,
			isTopicPublic: publicTopicIds.has(podcastEpisodeCard.topic.id),
			isTopicOwned: ownedTopicIds.has(podcastEpisodeCard.topic.id),
		}))

	return {
		profileTopics: topicCards.map((topicCard) => ({
			...topicCard,
			isPublic: publicTopicIds.has(topicCard.id),
			isOwned: ownedTopicIds.has(topicCard.id),
		})),
		pinnedTopicCount: topicRows.filter((topicRow) => toOwnFeaturePosition(topicRow, profileUserId) !== null).length,
		// the Topic Video cards, right before the podcast episode cards
		profileTopicPodcastEpisodeVideos: toProfilePodcastEpisodeCards(profileTopicVideoIds.podcastEpisodeIds),
		pinnedTopicPodcastEpisodeVideoCount: profileTopicVideoIds.pinnedTopicPodcastEpisodeVideoCount,
		profilePodcastEpisodes: toProfilePodcastEpisodeCards(profilePodcastEpisodeIds.podcastEpisodeIds),
		pinnedPodcastEpisodeCount: profilePodcastEpisodeIds.pinnedPodcastEpisodeCount,
	}
}

// the cards of a team's topic, podcast episode, Topic Video, and Topic Post sections
type TeamCards = {
	topicCards: TopicCard[]
	podcastEpisodeCards: PodcastEpisodeCard[]
	topicVideoCards: PodcastEpisodeCard[]
	topicPostCards: TopicPostCard[]
	topicPostCardsPage?: CardsPagePosition
}

/**
 * Loads the cards of a team's topic, podcast episode, Topic Video, and Topic Post sections from its topic rows that the reader
 * may open. The topics that their owners featured lead in their profile order, the newer first where two owners
 * featured at one position, and the rest follow in the home's trending order. The podcast episodes and the Topic Videos of
 * those topics follow the same rule, both read as cards at once. Every published Topic Post of those topics is listed,
 * the ones that their authors featured first in their profile order, then the rest newest first.
 */
export async function loadTeamCards(
	topicRows: (typeof topics.$inferSelect)[],
	userId: string | null,
	topicPostsPage?: number,
): Promise<TeamCards> {
	if (topicRows.length === 0) {
		return { topicCards: [], podcastEpisodeCards: [], topicVideoCards: [], topicPostCards: [] }
	}

	// the topics' cards in their profile order, the ids of their podcast episodes and Topic Videos, and their Topic Posts' cards
	const profileOrderTopicRows = topicRows.toSorted(compareTeamTopicProfileOrder)
	const topicIds = profileOrderTopicRows.map((topicRow) => topicRow.id)
	const [topicCards, profilePodcastEpisodeIds, profileTopicVideoIds, topicPostPage] = await Promise.all([
		toTopicCards(profileOrderTopicRows, userId),
		loadProfilePodcastEpisodeIds(topicIds),
		loadProfileTopicVideoIds(topicIds),
		loadProfileOrderTopicPostPage(inArray(topicPosts.topicId, topicIds), topicPostsPage),
	])

	// one read of both sections' podcast episodes as cards, each podcast episode once
	const { podcastEpisodeIds } = profilePodcastEpisodeIds
	const topicVideoPodcastEpisodeIds = profileTopicVideoIds.podcastEpisodeIds
	const podcastEpisodeCards = await loadPodcastEpisodeCards([
		...new Set([...podcastEpisodeIds, ...topicVideoPodcastEpisodeIds]),
	])
	return {
		topicCards,
		podcastEpisodeCards: toPodcastEpisodeCardList(podcastEpisodeCards, podcastEpisodeIds),
		topicVideoCards: toPodcastEpisodeCardList(podcastEpisodeCards, topicVideoPodcastEpisodeIds),
		topicPostCards: await toTopicPostCards(topicPostPage.rows),
		topicPostCardsPage: topicPostPage.position,
	}
}

/**
 * Compares two of a team's topics in their profile order, as the profile order's sql sorts them: each owner's
 * featured topics first by position, then the rest most viewed, then most followed, and the newest first last.
 */
export function compareTeamTopicProfileOrder(
	topicRowA: Pick<typeof topics.$inferSelect, "profileOrder" | "viewerCount" | "subscriberCount" | "createdAt">,
	topicRowB: Pick<typeof topics.$inferSelect, "profileOrder" | "viewerCount" | "subscriberCount" | "createdAt">,
): number {
	// a featured topic leads, by its position
	const [positionA, positionB] = [topicRowA.profileOrder, topicRowB.profileOrder]
	if ((positionA === null) !== (positionB === null)) {
		return positionA === null ? 1 : -1
	}
	if (positionA !== null && positionB !== null && positionA !== positionB) {
		return positionA - positionB
	}

	// an unfeatured topic by its views, then its followers
	if (positionA === null) {
		const trendingDifference =
			Number(topicRowB.viewerCount) - Number(topicRowA.viewerCount) ||
			topicRowB.subscriberCount - topicRowA.subscriberCount
		if (trendingDifference !== 0) {
			return trendingDifference
		}
	}

	// the newer first among the rest
	return topicRowB.createdAt.getTime() - topicRowA.createdAt.getTime()
}

// the Topic Post cards of a profile, with how many of the first are featured
type ProfileTopicPostCards = {
	profileTopicPosts: ProfileTopicPostCard[]
	pinnedTopicPostCount: number
	profileTopicPostRankChoices?: Pick<ProfileTopicPostCard, "id" | "title" | "topicName" | "isTopicPublic">[]
	profileTopicPostsPage?: CardsPagePosition
}

/**
 * Loads the cards of every published Topic Post of a person: the featured ones in their order, then the rest newest
 * first. The author reads every Topic Post. Other readers see Topic Posts from public topics.
 */
export async function loadProfileTopicPostCards(
	authorUserId: string,
	isAuthor: boolean,
	topicPostsPage?: number,
	shouldIncludeTopicPostRankChoices = true,
): Promise<ProfileTopicPostCards> {
	const {
		rows: topicPostRows,
		position,
		featuredCount,
	} = await loadProfileOrderTopicPostPage(
		and(eq(topicPosts.authorUserId, authorUserId), isAuthor ? undefined : eq(topics.visibility, "public")),
		topicPostsPage,
	)
	const topicPostCards = await toTopicPostCards(topicPostRows)

	// each card with whether its topic is public, and how many of the rows are featured
	return {
		profileTopicPostRankChoices:
			isAuthor && shouldIncludeTopicPostRankChoices && position && position.totalCount > topicPostCards.length
				? await db
						.select({
							id: topicPosts.id,
							title: topicPosts.title,
							topicName: topics.name,
							isTopicPublic: eq(topics.visibility, "public").mapWith(Boolean),
						})
						.from(topicPosts)
						.innerJoin(topics, eq(topics.id, topicPosts.topicId))
						.where(and(eq(topicPosts.authorUserId, authorUserId), isNotNull(topicPosts.publishedAt)))
						.orderBy(...PROFILE_TOPIC_POST_ORDER)
				: undefined,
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

// a topic's featured position on a profile, which counts only on a topic that the person owns
function toOwnFeaturePosition(topicRow: typeof topics.$inferSelect, profileUserId: string): number | null {
	return topicRow.ownerId === profileUserId ? topicRow.profileOrder : null
}

/**
 * Loads the topics of a person's card sections in their profile's order: the topics they own, and the topics held by
 * the teams they lead. A reader who sees only public topics gets the shown public ones alone, as every public list
 * does, and a team's only if the team is public and shows the person's membership. A private topic another member owns stays out until its Personal
 * sources text is converted. The person's own featured items lead in their order, then the home's trending order, most viewed,
 * then most followed, then newest.
 */
export function loadProfileTopicRows({
	profileUserId,
	profileReadAccess,
}: LoadProfileTopicRowsOptions): Promise<(typeof topics.$inferSelect)[]> {
	const isPublicOnly = profileReadAccess === "public"
	const ledTeamIds = toMemberTeamIdsQuery({ profileUserId, isLeaderOnly: true, isPublicOnly })
	return loadTopicRowsInProfileOrder({
		profileUserId,
		topicFilter: and(
			or(toOwnTopicFilter(profileUserId, profileReadAccess), toTeamTopicFilter({ teamIds: ledTeamIds, isPublicOnly })),
			isPublicOnly ? isPublicAndShown : undefined,
		),
	})
}

/**
 * Loads the topics of the All Topics table on the person's own profile: every topic they own, and every topic held
 * by a team they are an active member of, at every visibility, each once. A private topic another member owns stays
 * out until its Personal sources text is converted.
 */
export function loadProfileTableTopicRows(profileUserId: string): Promise<(typeof topics.$inferSelect)[]> {
	const memberTeamIds = toMemberTeamIdsQuery({ profileUserId, isLeaderOnly: false, isPublicOnly: false })
	return loadTopicRowsInProfileOrder({
		profileUserId,
		topicFilter: or(
			eq(topics.ownerId, profileUserId),
			toTeamTopicFilter({ teamIds: memberTeamIds, isPublicOnly: false }),
		),
	})
}

// the topics that match a filter, each once, with the person's own featured items leading and the rest in the trending order
function loadTopicRowsInProfileOrder({
	profileUserId,
	topicFilter,
}: {
	profileUserId: string
	topicFilter: SQL | undefined
}): Promise<(typeof topics.$inferSelect)[]> {
	// only the person's own topics keep their featured position
	const ownFeaturePosition = sql`case when ${topics.ownerId} = ${profileUserId} then ${topics.profileOrder} end`
	return db
		.select()
		.from(topics)
		.where(topicFilter)
		.orderBy(...toProfileTopicOrder(ownFeaturePosition))
}

/**
 * Loads published podcast episodes for a profile or team. Only the profile owner's own picks count on a profile.
 */
export async function loadProfilePodcastEpisodeIds(
	topicIds: string[],
	featureOwnerUserId?: string,
): Promise<{ podcastEpisodeIds: string[]; pinnedPodcastEpisodeCount: number }> {
	if (topicIds.length === 0) {
		return { podcastEpisodeIds: [], pinnedPodcastEpisodeCount: 0 }
	}

	// the podcast section includes episodes without a Topic Video
	const { rowIds, featuredCount } = await loadProfileSectionRowIds({
		topicIds,
		featureOwnerUserId,
		isTopicVideoSection: false,
	})
	return { podcastEpisodeIds: rowIds, pinnedPodcastEpisodeCount: featuredCount }
}

/**
 * Loads the published podcast episodes with ready Topic Videos for a profile or team, using the Topic Videos' own featured order.
 */
export async function loadProfileTopicVideoIds(
	topicIds: string[],
	featureOwnerUserId?: string,
): Promise<{ podcastEpisodeIds: string[]; pinnedTopicPodcastEpisodeVideoCount: number }> {
	if (topicIds.length === 0) {
		return { podcastEpisodeIds: [], pinnedTopicPodcastEpisodeVideoCount: 0 }
	}

	// the Topic Video section follows its own featured order
	const { rowIds, featuredCount } = await loadProfileSectionRowIds({
		topicIds,
		featureOwnerUserId,
		isTopicVideoSection: true,
	})
	return { podcastEpisodeIds: rowIds, pinnedTopicPodcastEpisodeVideoCount: featuredCount }
}

type LoadProfileSectionRowIdsOptions = {
	topicIds: string[]
	isTopicVideoSection: boolean
	featureOwnerUserId?: string
}

type ProfileSectionRowIds = { rowIds: string[]; featuredCount: number }

// both sections rank published episodes, with the ready Topic Video join only for Topic Videos
async function loadProfileSectionRowIds({
	topicIds,
	isTopicVideoSection,
	featureOwnerUserId,
}: LoadProfileSectionRowIdsOptions): Promise<ProfileSectionRowIds> {
	// on a profile only the person's own featured positions count
	const featurePosition = toFeaturePosition(
		isTopicVideoSection ? topicVideos.profileOrder : podcastEpisodes.profileOrder,
		featureOwnerUserId,
	)
	const podcastEpisodeQuery = db
		.select({ id: podcastEpisodes.id, topicId: podcastEpisodes.topicId, profileOrder: featurePosition })
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
	const sectionQuery = isTopicVideoSection
		? podcastEpisodeQuery.innerJoin(topicVideos, isReadyTopicVideoOfPodcastEpisode)
		: podcastEpisodeQuery

	// rank each topic's leading card before applying the candidate limit
	const profileSectionRows = await sectionQuery
		.where(toPublishedPodcastEpisodeFilter(topicIds))
		.orderBy(...toProfilePodcastEpisodeOrder(featurePosition))
		.limit(PODCAST_EPISODE_CANDIDATE_LIMIT)
	return toProfileSectionRowIds(profileSectionRows)
}

// the filter for the published podcast episodes of some topics
function toPublishedPodcastEpisodeFilter(topicIds: string[]): SQL | undefined {
	return and(
		inArray(podcastEpisodes.topicId, topicIds),
		eq(podcastEpisodes.status, "published"),
		isNotNull(podcastEpisodes.publishedAt),
	)
}

// a podcast episode's or a Topic Video's featured position, which on a profile counts only on a topic that the person owns
function toFeaturePosition(
	profileOrderColumn: AnyPgColumn,
	featureOwnerUserId: string | undefined,
): SQL<number | null> {
	return featureOwnerUserId
		? sql<number | null>`case when ${topics.ownerId} = ${featureOwnerUserId} then ${profileOrderColumn} end`
		: sql<number | null>`${profileOrderColumn}`
}

// the profile order of podcast episodes by their own featured positions or by their Topic Videos' featured positions: the
// featured ones by their position, then the most listened, newest first among ties
function toProfilePodcastEpisodeOrder(profileOrderColumn: SQL): SQL[] {
	// a long-running podcast must leave room for another topic's first episode
	const episodeRankWithinTopic = sql`row_number() over (partition by ${podcastEpisodes.topicId}
		order by ${profileOrderColumn} asc nulls last, ${podcastEpisodes.listenerCount} desc,
		${podcastEpisodes.publishedAt} desc, ${podcastEpisodes.id})`
	return [
		sql`${profileOrderColumn} is null`,
		asc(profileOrderColumn),
		sql`case when ${profileOrderColumn} is null then ${episodeRankWithinTopic} > 1 end`,
		sql`case when ${profileOrderColumn} is null then ${podcastEpisodes.listenerCount} end desc`,
		desc(podcastEpisodes.publishedAt),
		asc(podcastEpisodes.id),
	]
}

// a published podcast episode or Topic Video of a topic, with its profile order if it is featured
type ProfileSectionRow = { id: string; topicId: string | null; profileOrder: number | null }

/**
 * Keeps every featured pick and the highest-ranked card from each remaining topic. More cards from those topics
 * fill a short section in the original ranking order.
 */
export function toProfileSectionRowIds(profileSectionRows: ProfileSectionRow[]): ProfileSectionRowIds {
	// keep the ranked alternatives separate until every topic has had a turn
	const shownTopicIds = new Set<string>()
	const rowIds: string[] = []
	const additionalPodcastEpisodeIds: string[] = []
	let featuredCount = 0
	for (const { id, topicId, profileOrder } of profileSectionRows) {
		if (!topicId) {
			continue
		}

		// a topic with a featured card already has a place in the section
		const isFeatured = profileOrder !== null
		if (!isFeatured && shownTopicIds.has(topicId)) {
			additionalPodcastEpisodeIds.push(id)
			continue
		}

		// keep the row and mark its topic as shown
		shownTopicIds.add(topicId)
		rowIds.push(id)
		featuredCount += isFeatured ? 1 : 0
	}

	// a section with enough picks keeps its full list
	if (rowIds.length < PROFILE_SECTION_TARGET_CARD_COUNT) {
		rowIds.push(...additionalPodcastEpisodeIds.slice(0, PROFILE_SECTION_TARGET_CARD_COUNT - rowIds.length))
	}
	return { rowIds, featuredCount }
}
