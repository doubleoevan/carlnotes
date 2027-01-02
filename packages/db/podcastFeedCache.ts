// the Redis keys that a topic's rendered podcast feeds and film feeds are cached under, and deleting a topic's cached
// feeds
import { type PodcastEpisodeFormat, podcastEpisodeFormats } from "@carlnotes/contracts/podcast"
import { and, eq, gt } from "drizzle-orm"
import { db } from "./index"
import { deleteRedisKeys } from "./redis"
import { podcastFeedTokens } from "./schema/podcast"

const LISTENERS_PER_PAGE = 500

// a topic, the listener whose own feed it is, or null for the public feed, and the feed's format, audio by default
type ToPodcastFeedCacheKeyOptions = { topicId: string; listenerUserId: string | null; format?: PodcastEpisodeFormat }

/**
 * Returns the Redis key that a topic's rendered podcast feed or film feed is cached under, for the public feed or a
 * listener's own.
 */
export function toPodcastFeedCacheKey({
	topicId,
	listenerUserId,
	format = "audio",
}: ToPodcastFeedCacheKeyOptions): string {
	// the feed is stored gzipped, so its key names say so
	const feedName = format === "video" ? "gzipped-podcast-video-feed" : "gzipped-podcast-feed"
	return `${feedName}:${topicId}:${listenerUserId ?? "public"}`
}

/** Invalidate audio and film feeds together for one listener or a public feed. */
export function toPodcastFeedCacheKeys(topicId: string, listenerUserId: string | null): string[] {
	return podcastEpisodeFormats.map((format) => toPodcastFeedCacheKey({ topicId, listenerUserId, format }))
}

/**
 * Deletes every cached podcast feed and film feed of a topic, the public feeds and each listener's feeds.
 */
export async function deletePodcastFeedCache(topicId: string): Promise<void> {
	// Clear both public formats before walking listener feeds.
	await deleteRedisKeys(...toPodcastFeedCacheKeys(topicId, null))
	let lastUserId: string | undefined
	for (;;) {
		// Use the listener key from the Topic's unique index.
		const after = lastUserId === undefined ? undefined : gt(podcastFeedTokens.userId, lastUserId)
		const listeners: { userId: string }[] = await db
			.select({ userId: podcastFeedTokens.userId })
			.from(podcastFeedTokens)
			.where(and(eq(podcastFeedTokens.topicId, topicId), after))
			.orderBy(podcastFeedTokens.userId)
			.limit(LISTENERS_PER_PAGE)

		// Wait for the current delete before loading another page.
		if (!listeners.length) {
			return
		}
		await deleteRedisKeys(...listeners.flatMap(({ userId }) => toPodcastFeedCacheKeys(topicId, userId)))
		// Stop on a short page and otherwise resume after the last listener.
		if (listeners.length < LISTENERS_PER_PAGE) {
			return
		}
		lastUserId = listeners.at(-1)?.userId
	}
}
