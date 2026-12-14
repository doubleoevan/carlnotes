// the podcast episode and Topic Video sections of a profile or a team: which published podcast episodes each section
// lists in its profile order, how many of them are featured, and each one's topic, with the featured position a
// profile counts

import { db } from "@carlnotes/db"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, desc, eq, isNotNull, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { isReadyTopicVideoOfPodcastEpisode } from "./home/homeCardIds"

// how many published podcast episodes each section considers
const PODCAST_EPISODE_CANDIDATE_LIMIT = 500

// fill small Topic Video and podcast sections without dropping a featured pick or a topic's only card
const PROFILE_SECTION_TARGET_CARD_COUNT = 12

// a section's podcast episode ids in its order, how many of the first are featured, and each of their topics' visibility
// and owner by the topic's id
type SectionPodcastEpisodeIds = { podcastEpisodeIds: string[]; sectionTopicById: Map<string, SectionTopic> }

/**
 * Loads the published podcast episodes of the topics that match the filter for a profile or team, with their topics.
 * Only the profile owner's own picks count on a profile.
 */
export async function loadProfilePodcastEpisodeIds(
	topicFilter: SQL | undefined,
	featureOwnerUserId?: string,
): Promise<SectionPodcastEpisodeIds & { pinnedPodcastEpisodeCount: number }> {
	// the podcast section includes episodes without a Topic Video
	const { rowIds, featuredCount, sectionTopicById } = await loadProfileSectionRowIds({
		topicFilter,
		featureOwnerUserId,
		isTopicVideoSection: false,
	})
	return { podcastEpisodeIds: rowIds, pinnedPodcastEpisodeCount: featuredCount, sectionTopicById }
}

/**
 * Loads the published podcast episodes with ready Topic Videos of the topics that match the filter for a profile or
 * team, with their topics, using the Topic Videos' own featured order.
 */
export async function loadProfileTopicVideoIds(
	topicFilter: SQL | undefined,
	featureOwnerUserId?: string,
): Promise<SectionPodcastEpisodeIds & { pinnedTopicPodcastEpisodeVideoCount: number }> {
	// the Topic Video section follows its own featured order
	const { rowIds, featuredCount, sectionTopicById } = await loadProfileSectionRowIds({
		topicFilter,
		featureOwnerUserId,
		isTopicVideoSection: true,
	})
	return { podcastEpisodeIds: rowIds, pinnedTopicPodcastEpisodeVideoCount: featuredCount, sectionTopicById }
}

// the filter of the section's topics, whether the section lists Topic Videos, and on a profile whose picks count
type LoadProfileSectionRowIdsOptions = {
	topicFilter: SQL | undefined
	isTopicVideoSection: boolean
	featureOwnerUserId?: string
}

// whether a section card's topic is public, and who owns it
type SectionTopic = { isTopicPublic: boolean; topicOwnerId: string }

// a section's row ids, and how many of the first are featured
type ProfileSectionRowIds = { rowIds: string[]; featuredCount: number }

// both sections rank published episodes, with the ready Topic Video join only for Topic Videos
async function loadProfileSectionRowIds({
	topicFilter,
	isTopicVideoSection,
	featureOwnerUserId,
}: LoadProfileSectionRowIdsOptions): Promise<ProfileSectionRowIds & { sectionTopicById: Map<string, SectionTopic> }> {
	// on a profile only the person's own featured positions count
	const featurePosition = toFeaturePosition(
		isTopicVideoSection ? topicVideos.profileOrder : podcastEpisodes.profileOrder,
		featureOwnerUserId,
	)
	const podcastEpisodeQuery = db
		.select({
			id: podcastEpisodes.id,
			topicId: podcastEpisodes.topicId,
			profileOrder: featurePosition,
			isTopicPublic: eq(topics.visibility, "public").mapWith(Boolean),
			topicOwnerId: topics.ownerId,
		})
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
	const sectionQuery = isTopicVideoSection
		? podcastEpisodeQuery.innerJoin(topicVideos, isReadyTopicVideoOfPodcastEpisode)
		: podcastEpisodeQuery

	// rank each topic's leading card before applying the candidate limit
	const profileSectionRows = await sectionQuery
		.where(and(topicFilter, eq(podcastEpisodes.status, "published"), isNotNull(podcastEpisodes.publishedAt)))
		.orderBy(...toProfilePodcastEpisodeOrder(featurePosition))
		.limit(PODCAST_EPISODE_CANDIDATE_LIMIT)

	// the section's ids, and each row's topic
	const sectionTopicById = new Map(
		profileSectionRows.map(({ topicId, isTopicPublic, topicOwnerId }) => [
			topicId ?? "",
			{ isTopicPublic, topicOwnerId },
		]),
	)
	return { ...toProfileSectionRowIds(profileSectionRows), sectionTopicById }
}

/**
 * Returns a topic's, a podcast episode's, or a Topic Video's featured position from its profile order column. On a
 * profile it counts only on a topic that the person owns.
 */
export function toFeaturePosition(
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
