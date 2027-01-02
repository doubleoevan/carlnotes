// the eligible chapters shared by the window's Play button and its recent updates video

import { and, desc, eq, gt, inArray, isNotNull, lte, or, type SQLWrapper, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toActivatedAfterFilter, toActivatedScanFilter, toPlatformAdminFilter } from "./contentFilters"
import { db, isFindingShown } from "./index"
import { toPodcastEpisodeViewFilter } from "./podcastEpisodeFilters"
import { podcastEpisodeChapters, podcastEpisodes, topicVideos } from "./schema/podcast"
import { findings, scans } from "./schema/scans"
import { topics } from "./schema/topics"
import type { TopicIdsByUpdatesGroup } from "./topicUpdatesGroups"

// the reader, the Topics visible in this window, and the two ends of its publication window
type RecentUpdatesVideoWindow = {
	userId: string | null
	topicIds: string[] | TopicIdsByUpdatesGroup
	since: Date
	until: Date
}

// the historical mix ends its opening theme at second 60 and starts its closing theme 20 seconds before the last word
const HISTORICAL_OPENING_MUSIC_END_SECONDS = 60
const HISTORICAL_CLOSING_MUSIC_OVERLAP_SECONDS = 20

// Allow one chapter per second of the ten-minute program.
export const RECENT_VIDEO_CHAPTER_LIMIT = 600

/** Checks the entire window for one playable chapter, without loading the playlist. */
export async function hasRecentUpdatesVideo(window: RecentUpdatesVideoWindow): Promise<boolean> {
	if (Array.isArray(window.topicIds) && !window.topicIds.length) {
		return false
	}
	const rows = await recentUpdatesVideoExistenceQuery(window)
	return rows.length > 0
}

/** Selects one ID for header availability. PostgreSQL can stop as soon as the eligible relation yields it. */
export function recentUpdatesVideoExistenceQuery(window: RecentUpdatesVideoWindow) {
	const eligible = eligibleChapters(window).as("playable_chapter")
	return db.select({ id: eligible.chapterId }).from(eligible).limit(1)
}

/** Reads playable ranges for the window, or just the narrations competing with a requested chapter. */
export async function loadRecentUpdatesVideoChapters(window: RecentUpdatesVideoWindow, chapterId?: string) {
	if (Array.isArray(window.topicIds) && !window.topicIds.length) {
		return []
	}
	if (chapterId !== undefined) {
		return eligibleChapters(window, chapterId)
	}
	// Keep the most recent Topic group intact before applying the program limit.
	const selected = newestNarrations(window)
	const topicTime = sql`max(date_trunc('milliseconds',${selected.publishedAt})) over (partition by ${selected.topicId})`
	return db
		.select()
		.from(selected)
		.orderBy(desc(topicTime), sql`${selected.topicId} collate "und-x-icu"`, ...narrationOrder(selected))
		.limit(RECENT_VIDEO_CHAPTER_LIMIT)
}

type NarrationOrderColumns = Record<
	"publishedAt" | "podcastEpisodeId" | "position" | "findingId" | "chapterId",
	SQLWrapper
>

// Match the millisecond precision and stable identifiers used by both player adapters.
function narrationOrder(chapter: NarrationOrderColumns) {
	return [
		sql`date_trunc('milliseconds',${chapter.publishedAt}) desc`,
		sql`${chapter.podcastEpisodeId} collate "und-x-icu"`,
		sql`${chapter.position}`,
		sql`${chapter.findingId} collate "und-x-icu"`,
		sql`${chapter.chapterId}`,
	]
}

// Deduplicate after every permission, publication and trimming check.
function newestNarrations(window: RecentUpdatesVideoWindow) {
	const chapter = eligibleChapters(window).as("eligible")
	return db
		.selectDistinctOn([chapter.findingId])
		.from(chapter)
		.orderBy(chapter.findingId, ...narrationOrder(chapter))
		.as("narrations")
}

/** Preserve the three most represented Topics in a window larger than the playback limit. */
export async function loadRecentVideoTopicNames(window: RecentUpdatesVideoWindow) {
	const chapter = eligibleChapters(window).as("playlist_topics")
	const names = await db
		.select({ name: chapter.topicName })
		.from(chapter)
		.groupBy(chapter.topicId, chapter.topicName)
		.orderBy(
			sql`count(distinct ${chapter.findingId}) desc`,
			sql`max(date_trunc('milliseconds',${chapter.publishedAt})) desc`,
			sql`${chapter.topicId} collate "und-x-icu"`,
		)
		.limit(3)
	return names.map((row) => row.name)
}

// Accept a finite set of explicit IDs or the current reader's unexecuted membership queries.
function toWindowTopicFilter(topicIds: RecentUpdatesVideoWindow["topicIds"]) {
	if (Array.isArray(topicIds)) {
		return inArray(topics.id, topicIds)
	}
	const filters = Object.values(topicIds).flatMap((query) => (query ? [inArray(topics.id, query)] : []))
	return or(...filters) ?? sql`false`
}

// one SQL predicate applies the visibility, publication time and positive-range checks to both reads
function eligibleChapters({ userId, topicIds, since, until }: RecentUpdatesVideoWindow, chapterId?: string) {
	// a clip request looks up its Finding by chapter ID and uses the Finding index for its other narrations
	const requestedChapter = alias(podcastEpisodeChapters, "requested_chapter")
	const requestedFinding =
		chapterId === undefined
			? undefined
			: eq(
					podcastEpisodeChapters.findingId,
					db
						.select({ id: requestedChapter.findingId })
						.from(requestedChapter)
						.where(eq(requestedChapter.id, chapterId)),
				)

	// older episodes already include the opening lead in their stored chapter times
	const finalChapter = alias(podcastEpisodeChapters, "final_chapter")
	const finalChapterEnd = db
		.select({ end: finalChapter.endSeconds })
		.from(finalChapter)
		.where(eq(finalChapter.podcastEpisodeId, podcastEpisodes.id))
		.orderBy(desc(finalChapter.position))
		.limit(1)
	// read the opening and closing bounds
	const bounds = podcastEpisodes.musicBounds
	const openingEnd = sql`case when ${bounds} is null then ${HISTORICAL_OPENING_MUSIC_END_SECONDS}::real else (${bounds}->>'openingMusicEndSeconds')::real end`
	const closingStart = sql`case when ${bounds} is null then greatest(0, (${finalChapterEnd}) - ${HISTORICAL_CLOSING_MUSIC_OVERLAP_SECONDS}::real) else (${bounds}->>'closingMusicStartSeconds')::real end`
	// trim the chapter to the available media
	const startSeconds = sql<number>`greatest(0, ${podcastEpisodeChapters.startSeconds}, ${openingEnd})`.mapWith(Number)
	const endSeconds =
		sql<number>`least(${topicVideos.durationSeconds}, ${podcastEpisodeChapters.endSeconds}, ${closingStart})`.mapWith(
			Number,
		)

	// join through a visible Finding on the same Topic as the published episode
	return db
		.select({
			topicId: sql<string>`${topics.id}`.as("selected_topic_id"),
			topicName: topics.name,
			findingId: sql<string>`${findings.id}`.as("selected_finding_id"),
			podcastEpisodeId: sql<string>`${podcastEpisodes.id}`.as("selected_episode_id"),
			chapterId: sql<string>`${podcastEpisodeChapters.id}`.as("chapter_id"),
			title: podcastEpisodeChapters.title,
			episodeTitle: sql<string | null>`${podcastEpisodes.title}`.mapWith(podcastEpisodes.title).as("episode_title"),
			sourceUrl: podcastEpisodeChapters.sourceUrl,
			season: podcastEpisodes.season,
			episodeNumber: podcastEpisodes.episodeNumber,
			position: podcastEpisodeChapters.position,
			publishedAt: podcastEpisodes.publishedAt,
			filmRevision: topicVideos.updatedAt,
			startSeconds: startSeconds.as("playable_start"),
			endSeconds: endSeconds.as("playable_end"),
		})
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.innerJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.innerJoin(podcastEpisodeChapters, eq(podcastEpisodeChapters.podcastEpisodeId, podcastEpisodes.id))
		.innerJoin(findings, and(eq(findings.id, podcastEpisodeChapters.findingId), eq(findings.topicId, topics.id)))
		.innerJoin(scans, eq(scans.id, findings.scanId))
		.where(
			// limit results to visible chapters within the publication window
			and(
				requestedFinding,
				toWindowTopicFilter(topicIds),
				eq(podcastEpisodes.status, "published"),
				gt(podcastEpisodes.publishedAt, since),
				lte(podcastEpisodes.publishedAt, until),
				eq(topicVideos.status, "ready"),
				isNotNull(topicVideos.filmKey),
				isNotNull(topicVideos.durationSeconds),
				or(toPodcastEpisodeViewFilter(userId), userId ? toPlatformAdminFilter(userId) : undefined),
				toActivatedAfterFilter(userId, podcastEpisodes.publishedAt),
				toActivatedScanFilter(userId),
				isFindingShown,
				gt(endSeconds, startSeconds),
			),
		)
}
