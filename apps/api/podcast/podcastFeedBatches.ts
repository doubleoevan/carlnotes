import type { PodcastEpisodeFormat } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { and, desc, eq, isNotNull, type SQL, sql } from "drizzle-orm"
import {
	loadSubscriberActivatedAt,
	type PodcastEpisodeRow,
	type TopicRow,
	toListenableTopicPodcastEpisodeFilter,
} from "./podcastEpisodeRows"

// Read only the fields used in the feed and keep the timestamp's full precision for the cursor.
export const feedEpisodeColumns = {
	id: podcastEpisodes.id,
	title: podcastEpisodes.title,
	description: podcastEpisodes.description,
	season: podcastEpisodes.season,
	episodeNumber: podcastEpisodes.episodeNumber,
	// Use the recording's duration and size for the enclosure.
	durationSeconds: podcastEpisodes.durationSeconds,
	audioByteSize: podcastEpisodes.audioByteSize,
	imageHash: podcastEpisodes.imageHash,
	publishedAt: podcastEpisodes.publishedAt,
	publishedAtText: sql<string>`${podcastEpisodes.publishedAt}::text`,
}

type FeedEpisodeRow = Pick<PodcastEpisodeRow, Exclude<keyof typeof feedEpisodeColumns, "publishedAtText">> & {
	videoByteSize?: number | null
}
const FEED_BATCH_SIZE = 100

/** Resolve access once, then yield complete batches without keeping the history in the request memo. */
export async function* loadPodcastFeedBatches(
	topic: TopicRow,
	userId: string | null,
	format: PodcastEpisodeFormat,
): AsyncGenerator<FeedEpisodeRow[]> {
	// Apply the same recording and activation gates as a season request.
	const subscriberActivatedAt = isPodcastEpisodeRecordingConfigured()
		? await loadSubscriberActivatedAt(topic, userId)
		: null
	if (subscriberActivatedAt === null) {
		return
	}
	// Keep access fixed across batches and omit episodes that lack a publication date.
	const listenableEpisodeFilter = toListenableTopicPodcastEpisodeFilter({ topicId: topic.id, subscriberActivatedAt })
	let afterEpisodeFilter: SQL | undefined
	while (true) {
		// Join ready films directly so the request memo never retains every film.
		const query = db
			.select({
				...feedEpisodeColumns,
				...(format === "video" ? { videoByteSize: topicVideos.byteSize } : {}),
			})
			.from(podcastEpisodes)
		const feedQuery =
			format === "video"
				? query.innerJoin(
						topicVideos,
						and(eq(topicVideos.podcastEpisodeId, podcastEpisodes.id), eq(topicVideos.status, "ready")),
					)
				: query

		// Page after the film filter so a sparse film feed still reaches the oldest item.
		const episodes = await feedQuery
			.where(and(listenableEpisodeFilter, isNotNull(podcastEpisodes.publishedAt), afterEpisodeFilter))
			.orderBy(desc(podcastEpisodes.publishedAt), podcastEpisodes.id)
			.limit(FEED_BATCH_SIZE)
		const lastEpisode = episodes.at(-1)
		if (lastEpisode) {
			yield episodes
		}

		// Continue at an older timestamp or the next id at exactly the same timestamp.
		if (!lastEpisode || episodes.length < FEED_BATCH_SIZE) {
			return
		}
		const publishedAt = sql`${lastEpisode.publishedAtText}::timestamptz`
		afterEpisodeFilter = sql`${podcastEpisodes.publishedAt} <= ${publishedAt} and
			(${podcastEpisodes.publishedAt} < ${publishedAt} or ${podcastEpisodes.id} > ${lastEpisode.id})`
	}
}
