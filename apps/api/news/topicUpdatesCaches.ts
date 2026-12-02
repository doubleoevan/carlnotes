// the caches of a news window's first page: a profile's that every visitor shares, and a person's own, which their own
// writes clear

import {
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
	topicUpdatesWindows,
} from "@carlnotes/contracts/topicUpdates"
import { cacheJson, deleteRedisKeys } from "@carlnotes/db/redis"
import { type ReadTopicUpdatesOptions, readTopicUpdates } from "./readTopicUpdates"

// how long a cached first page lasts
const TOPIC_UPDATES_FIRST_PAGE_TTL_MS = 60_000

/**
 * Reads one page of a person's news through the first page's caches. A visitor's first page of a profile's window is
 * shared by every visitor, and a person's own first page of a window is theirs alone. A signed-in read of someone
 * else's news, a later page, a read with a cursor, and a read of another page size are read each time.
 */
export function readCachedTopicUpdates(
	topicUpdatesRead: ReadTopicUpdatesOptions & { profileUserId: string },
): Promise<TopicUpdatesResponse | null> {
	// only a window's first page of the usual size is cached
	const { profileUserId, userId, window, page, cursor, pageSize } = topicUpdatesRead
	const loadTopicUpdates = (): Promise<TopicUpdatesResponse | null> => readTopicUpdates(topicUpdatesRead)
	if (page !== 1 || cursor || pageSize !== undefined) {
		return loadTopicUpdates()
	}

	// a visitor's copy of the profile's window, and the person's own copy of theirs
	if (userId === null) {
		return cacheJson({
			key: `visitor-news:${profileUserId}:${window}`,
			ttlMs: TOPIC_UPDATES_FIRST_PAGE_TTL_MS,
			load: loadTopicUpdates,
		})
	}
	if (userId === profileUserId) {
		return cacheJson({
			key: toOwnTopicUpdatesKey(userId, window, topicUpdatesRead.place),
			ttlMs: TOPIC_UPDATES_FIRST_PAGE_TTL_MS,
			load: loadTopicUpdates,
		})
	}
	return loadTopicUpdates()
}

/**
 * Deletes a person's own first page of every window in one delete, after their own write that their news shows: a
 * Comment, a reaction, a Topic Post's publish or delete, or a follow.
 */
export async function clearOwnTopicUpdates(userId: string): Promise<void> {
	await deleteRedisKeys(
		...topicUpdatesWindows.flatMap((window) => [
			toOwnTopicUpdatesKey(userId, window),
			toOwnTopicUpdatesKey(userId, window, "home"),
		]),
	)
}

// the key of a person's own first page of a window
function toOwnTopicUpdatesKey(userId: string, window: TopicUpdatesWindow, place?: "home"): string {
	return place === "home" ? `home-topic-updates:${userId}:${window}` : `own-news:${userId}:${window}`
}
