// the Redis copies of the page reads that every visitor shares: their keys, how long each lives, the read-through load
// that fills one, and the deletes that clear them
import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { HOUR_MS } from "@carlnotes/contracts/time"
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { db } from "./index"
import { cacheJson, deleteRedisKeys, runWithRedis } from "./redis"
import { podcastEpisodes } from "./schema/podcast"
import { teamTopics } from "./schema/teamTopics"
import { topicPosts } from "./schema/topicPosts"
import { topics } from "./schema/topics"

// the pages whose visitor read has a copy
type VisitorPageKind = "profile" | "team" | "home" | "dashboard" | "topic" | "podcastEpisode" | "topicPost"

// how long each page's copy lives: a minute for the profile, the team page, the home, and a Dashboard page, and half a
// minute for the topic page, the podcast episode page, and the Topic Post page
const VISITOR_PAGE_TTL_MS: Record<VisitorPageKind, number> = {
	profile: 60_000,
	team: 60_000,
	home: 60_000,
	dashboard: 60_000,
	topic: 30_000,
	podcastEpisode: 30_000,
	topicPost: 30_000,
}

// the prefix of every visitor page copy's key
const VISITOR_PAGE_KEY_PREFIX = "visitor-page"

// how long a topic's page version is kept, far longer than any copy stored with it
const TOPIC_PAGES_VERSION_TTL_MS = HOUR_MS

// a page read's copy key, the topic whose page version the copy is stored with if it has one, its page's kind for the
// lifetime, the load that builds the visitor's read, and whether a built read is the page every visitor shares
type ReadVisitorPageOptions<PageRead> = {
	key: string
	versionedTopicId?: string
	pageKind: VisitorPageKind
	load: () => Promise<PageRead>
	isShared: (pageRead: PageRead) => boolean
}

/**
 * Returns a visitor's page read from its copy, or builds it on a miss and stores it for its page's lifetime if it is
 * shared. A copy stored with an earlier page version of its topic is a miss. A missing or gated page is returned and
 * never stored. While Redis is unreachable each read builds its own.
 */
export async function readVisitorPage<PageRead>({
	key,
	versionedTopicId,
	pageKind,
	load,
	isShared,
}: ReadVisitorPageOptions<PageRead>): Promise<PageRead> {
	const topicPagesVersion = versionedTopicId ? await loadTopicPagesVersion(versionedTopicId) : undefined
	return cacheJson({
		key,
		version: topicPagesVersion,
		ttlMs: VISITOR_PAGE_TTL_MS[pageKind],
		load,
		isStorable: isShared,
	})
}

/**
 * Returns the page version of a topic, which every copy of its podcast episodes' and Topic Posts' pages is stored with.
 * A read that failed returns a version that no copy has.
 */
export async function loadTopicPagesVersion(topicId: string): Promise<string> {
	const storedVersion = await runWithRedis(
		"get",
		async (client) => (await client.get(toTopicPagesVersionKey(topicId))) ?? "0",
	)
	return storedVersion ?? crypto.randomUUID()
}

/**
 * Returns the id of a Topic Post's topic, which never changes, or null for a missing post.
 */
export function loadTopicIdOfTopicPost(topicPostId: string): Promise<string | null> {
	return loadCachedTopicId(`topic-id:topic-post:${topicPostId}`, () =>
		db.select({ topicId: topicPosts.topicId }).from(topicPosts).where(eq(topicPosts.id, topicPostId)),
	)
}

/**
 * Returns the id of a podcast episode's topic, which never changes, or null for a missing podcast episode.
 */
export function loadTopicIdOfPodcastEpisode(podcastEpisodeId: string): Promise<string | null> {
	return loadCachedTopicId(`topic-id:podcast-episode:${podcastEpisodeId}`, () =>
		db
			.select({ topicId: podcastEpisodes.topicId })
			.from(podcastEpisodes)
			.where(eq(podcastEpisodes.id, podcastEpisodeId)),
	)
}

// a topic id, cached for an hour. a missing row is never cached
function loadCachedTopicId(
	key: string,
	readRows: () => PromiseLike<{ topicId: string | null }[]>,
): Promise<string | null> {
	return cacheJson({
		key,
		ttlMs: HOUR_MS,
		load: async () => (await readRows())[0]?.topicId ?? null,
		isStorable: (topicId) => topicId !== null,
	})
}

// the Redis key of a topic's page version
function toTopicPagesVersionKey(topicId: string): string {
	return `topic-pages-version:${topicId}`
}

/**
 * Returns the key of a person's profile copy.
 */
export function toVisitorProfilePageKey(profileUserId: string): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:profile:${profileUserId}`
}

/**
 * Returns the key of a team page's copy.
 */
export function toVisitorTeamPageKey(teamId: string): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:team:${teamId}`
}

/**
 * Returns the key of the home's copy.
 */
export function toVisitorHomePageKey(): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:home`
}

/**
 * Returns the key of a Dashboard page's copy.
 */
export function toVisitorDashboardPageKey({ dashboardKind, subjectId }: DashboardSubject): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:dashboard:${dashboardKind}:${subjectId}`
}

/**
 * Returns the key of a topic page's copy.
 */
export function toVisitorTopicPageKey(topicId: string): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:topic:${topicId}`
}

// a published podcast episode by its topic, its season, and its number in the season
export type PodcastEpisodePageAddress = { topicId: string; season: number; episodeNumber: number }

/**
 * Returns the key of a podcast episode page's copy.
 */
export function toVisitorPodcastEpisodePageKey({ topicId, season, episodeNumber }: PodcastEpisodePageAddress): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:podcast-episode:v2:${topicId}:${season}:${episodeNumber}`
}

/**
 * Returns the key of a Topic Post page's copy.
 */
export function toVisitorTopicPostPageKey(topicPostId: string): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:topic-post:v2:${topicPostId}`
}

// the keys of a topic's own copies and of the profiles and team pages that show it, and those people and teams. its
// podcast episodes' and Topic Posts' copies are cleared through its page version
export type VisitorPagesOfTopic = { pageKeys: string[]; profileUserIds: string[]; teamIds: string[] }

/**
 * Clears the copies of every page that shows the topics: each topic's page, its podcast episode pages, its Topic Post
 * pages, its owner's profile, its Topic Posts' authors' profiles, and the page of each team that holds it.
 */
export async function clearVisitorPagesOfTopic(...topicIds: string[]): Promise<void> {
	const visitorPagesOfTopics = await loadVisitorPagesOfTopics(topicIds)
	await Promise.all([
		deleteRedisKeys(...new Set(visitorPagesOfTopics.flatMap(({ pageKeys }) => pageKeys))),
		...new Set(topicIds).values().map(replaceTopicPagesVersion),
	])
}

/**
 * Gives a topic a new page version, so every stored copy of its podcast episodes' and Topic Posts' pages and cards is
 * a miss and expires on its own.
 */
export async function replaceTopicPagesVersion(topicId: string): Promise<void> {
	await runWithRedis("set", (client) =>
		client.set(toTopicPagesVersionKey(topicId), crypto.randomUUID(), "PX", TOPIC_PAGES_VERSION_TTL_MS),
	)
}

/**
 * Deletes the copies of the profiles of the people.
 */
export async function clearVisitorProfilePages(...profileUserIds: string[]): Promise<void> {
	await deleteRedisKeys(...profileUserIds.map(toVisitorProfilePageKey))
}

/**
 * Deletes the copies of the teams' pages.
 */
export async function clearVisitorTeamPages(...teamIds: string[]): Promise<void> {
	await deleteRedisKeys(...teamIds.map(toVisitorTeamPageKey))
}

/**
 * Deletes the copies of the Topic Posts' pages.
 */
export async function clearVisitorTopicPostPages(...topicPostIds: string[]): Promise<void> {
	await deleteRedisKeys(...topicPostIds.map(toVisitorTopicPostPageKey))
}

/**
 * Deletes the copies of the Dashboards' pages.
 */
export async function clearVisitorDashboardPages(...dashboardSubjects: DashboardSubject[]): Promise<void> {
	await deleteRedisKeys(...dashboardSubjects.map(toVisitorDashboardPageKey))
}

/**
 * Returns the keys of a topic's own copies and of the profiles and team pages that show it, and those people and teams,
 * read in one statement. A delete reads them before its rows go, because a topic that is gone keeps only its own page's
 * key.
 */
export async function loadVisitorPagesOfTopic(topicId: string): Promise<VisitorPagesOfTopic> {
	const [topicPageRow] = await loadTopicPageRows([topicId])
	return toVisitorPagesOfTopic(topicId, topicPageRow)
}

/**
 * Returns each topic's page copy keys with the people and teams whose pages show it, for every topic in one statement.
 */
async function loadVisitorPagesOfTopics(topicIds: string[]): Promise<VisitorPagesOfTopic[]> {
	// one row a topic, in one statement, and the keys of each topic's page copies
	const uniqueTopicIds = [...new Set(topicIds)]
	if (uniqueTopicIds.length === 0) {
		return []
	}
	const topicPageRows = await loadTopicPageRows(uniqueTopicIds)
	const topicPageRowById = new Map(topicPageRows.map((topicPageRow) => [topicPageRow.topicId, topicPageRow]))
	return uniqueTopicIds.map((topicId) => toVisitorPagesOfTopic(topicId, topicPageRowById.get(topicId)))
}

/**
 * Returns each topic's owner, holding teams, and the authors of its published Topic Posts.
 */
function loadTopicPageRows(topicIds: string[]): Promise<TopicPageRow[]> {
	return db
		.select({
			topicId: topics.id,
			ownerId: topics.ownerId,
			teamId: topics.teamId,
			sharedTeamIds: sql<
				string[] | null
			>`(select array_agg(${teamTopics.teamId}) from ${teamTopics} where ${teamTopics.topicId} = ${topics.id})`,
			authorUserIds: sql<
				string[] | null
			>`(select array_agg(distinct ${topicPosts.authorUserId}) from ${topicPosts} where ${and(eq(topicPosts.topicId, topics.id), isNotNull(topicPosts.publishedAt))})`,
		})
		.from(topics)
		.where(inArray(topics.id, topicIds))
}

// one topic's row as the page copy keys read it. a topic with none of a kind reads null for it
type TopicPageRow = {
	topicId: string
	ownerId: string
	teamId: string | null
	sharedTeamIds: string[] | null
	authorUserIds: string[] | null
}

/**
 * Returns the keys of one topic's page copies from its row, or its own page's key alone for a topic that is gone.
 */
function toVisitorPagesOfTopic(topicId: string, topicPageRow: TopicPageRow | undefined): VisitorPagesOfTopic {
	if (!topicPageRow) {
		return { pageKeys: [toVisitorTopicPageKey(topicId)], profileUserIds: [], teamIds: [] }
	}

	// the profiles and team pages that list the topic or its Topic Posts. a topic with none of a kind reads null for it
	const profileUserIds = [...new Set([topicPageRow.ownerId, ...(topicPageRow.authorUserIds ?? [])])]
	const teamIds = [topicPageRow.teamId, ...(topicPageRow.sharedTeamIds ?? [])].filter((teamId) => teamId !== null)
	// A permission change also invalidates both the ordinary and version-mismatch preview lookups.
	const pageKeys = [
		toVisitorTopicPageKey(topicId),
		`card-lookup:topic:${topicId}`,
		`card-lookup:topic:${topicId}:recheck`,
		...profileUserIds.map(toVisitorProfilePageKey),
		...teamIds.map(toVisitorTeamPageKey),
	]
	return { pageKeys, profileUserIds, teamIds }
}

/** Each platform Dashboard window has its own visitor copy. */
export function toVisitorPlatformDashboardPageKey(
	window: import("@carlnotes/contracts/platformDashboard").PlatformDashboardWindow,
): string {
	return `${VISITOR_PAGE_KEY_PREFIX}:platformDashboard:${window}`
}
