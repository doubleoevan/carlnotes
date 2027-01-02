import { db } from "@carlnotes/db"
import { memoizeRowsById } from "@carlnotes/db/requestMemo"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { and, eq } from "drizzle-orm"
import { lastScanSummary, shownFindingCount } from "../seo"
import { type PodcastEpisodeRow, podcastEpisodeColumns, type TopicRow } from "./podcastEpisodeRows"

// the topic, the season, and the episode number within the season that name a podcast episode page
export type PodcastEpisodePageRef = { topicId: string; season: number; episodeNumber: number }

// what a podcast episode's page reads in one row beside the published podcast episode and its topic: its script, home
// order, and image fields, when its scan started, its topic owner's identity, and what the page's head reads of its
// topic, the last scan summary and the shown finding count
const podcastEpisodePageRowColumns = {
	podcastEpisodeRow: podcastEpisodeColumns,
	podcastEpisodePageFields: {
		script: podcastEpisodes.script,
		homeOrder: podcastEpisodes.homeOrder,
		imageOrigin: podcastEpisodes.imageOrigin,
		imagePrompt: podcastEpisodes.imagePrompt,
	},
	topic: topics,
	scanStartedAt: scans.startedAt,
	owner: {
		userId: users.id,
		username: users.username,
		avatarSource: users.avatarSource,
		avatarKey: users.avatarKey,
		image: users.image,
	},
	topicHeadFields: { scanSummary: lastScanSummary, keptCount: shownFindingCount },
}

// the published podcast episode at a page's address, with everything its page and its head read in the same row
export type PodcastEpisodePageRow = {
	podcastEpisodeRow: PodcastEpisodeRow
	podcastEpisodePageFields: Pick<
		typeof podcastEpisodes.$inferSelect,
		"script" | "homeOrder" | "imageOrigin" | "imagePrompt"
	>
	topic: TopicRow
	scanStartedAt: Date | null
	owner: Pick<typeof users.$inferSelect, "username" | "avatarSource" | "avatarKey" | "image"> & { userId: string }
	topicHeadFields: { scanSummary: string | null; keptCount: number }
}

/**
 * Loads the published podcast episode at a season and episode number with its topic of any visibility, its page's
 * fields, its topic's owner, and its head's topic fields, in one read once a request that only reads, or null.
 */
export async function loadPodcastEpisodePageRow({
	topicId,
	season,
	episodeNumber,
}: PodcastEpisodePageRef): Promise<PodcastEpisodePageRow | null> {
	// the published podcast episode of the topic at the season and episode number
	const pageRef = `${topicId}:${season}:${episodeNumber}`
	const podcastEpisodePageRowByPageRef = await memoizeRowsById("podcast-episode-page-rows", [pageRef], async () => {
		// the podcast episode joined to its topic, its topic's owner, and its scan
		const [podcastEpisodePageRow] = await db
			.select(podcastEpisodePageRowColumns)
			.from(podcastEpisodes)
			.innerJoin(topics, eq(podcastEpisodes.topicId, topics.id))
			.innerJoin(users, eq(users.id, topics.ownerId))
			.leftJoin(scans, eq(podcastEpisodes.scanId, scans.id))
			.where(
				and(
					eq(podcastEpisodes.topicId, topicId),
					eq(podcastEpisodes.season, season),
					eq(podcastEpisodes.episodeNumber, episodeNumber),
					eq(podcastEpisodes.status, "published"),
				),
			)
		return new Map(podcastEpisodePageRow ? [[pageRef, podcastEpisodePageRow]] : [])
	})
	const podcastEpisodePageRow = podcastEpisodePageRowByPageRef.get(pageRef)
	return isPodcastEpisodeRecordingConfigured() && podcastEpisodePageRow ? podcastEpisodePageRow : null
}
