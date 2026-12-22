// the eligible chapters shared by the window's Play button and its recent updates video

import { and, desc, eq, gt, inArray, isNotNull, lte, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toActivatedAfterFilter, toActivatedScanFilter, toPlatformAdminFilter } from "./contentFilters"
import { db, isFindingShown } from "./index"
import { toPodcastEpisodeViewFilter } from "./podcastEpisodeFilters"
import { podcastEpisodeChapters, podcastEpisodes, topicVideos } from "./schema/podcast"
import { findings, scans } from "./schema/scans"
import { topics } from "./schema/topics"

// the reader, the Topics visible in this window, and the two ends of its publication window
type RecentUpdatesVideoWindow = { userId: string | null; topicIds: string[]; since: Date; until: Date }

// the historical mix ends its opening theme at second 60 and starts its closing theme 20 seconds before the last word
const HISTORICAL_OPENING_MUSIC_END_SECONDS = 60
const HISTORICAL_CLOSING_MUSIC_OVERLAP_SECONDS = 20

/** Checks the entire window for one playable chapter, without loading the playlist. */
export async function hasRecentUpdatesVideo(window: RecentUpdatesVideoWindow): Promise<boolean> {
	if (!window.topicIds.length) {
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
	if (!window.topicIds.length) {
		return []
	}
	return eligibleChapters(window, chapterId)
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
			topicId: topics.id,
			topicName: topics.name,
			findingId: findings.id,
			podcastEpisodeId: podcastEpisodes.id,
			chapterId: sql<string>`${podcastEpisodeChapters.id}`.as("chapter_id"),
			title: podcastEpisodeChapters.title,
			episodeTitle: podcastEpisodes.title,
			sourceUrl: podcastEpisodeChapters.sourceUrl,
			season: podcastEpisodes.season,
			episodeNumber: podcastEpisodes.episodeNumber,
			position: podcastEpisodeChapters.position,
			publishedAt: podcastEpisodes.publishedAt,
			filmRevision: topicVideos.updatedAt,
			startSeconds,
			endSeconds,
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
				inArray(topics.id, topicIds),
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
