// a Topic Post's takes: Carl's Take while Carl reads, the page's reads while it waits for the take, and a link Topic
// Post's author's take

import { MINUTE_MS } from "@carlnotes/contracts/time"
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"

// how long after a Topic Post's publish, or after a published Topic Post's link changed, its page waits for Carl's Take
const CARL_READING_MS = 5 * MINUTE_MS

// how long the page waits between its reads while Carl reads: 5 seconds, then 10, then 20 from then on
const CARL_READING_POLL_DELAYS_MS = [5000, 10_000, 20_000]

/**
 * Returns whether a Topic Post's page shows Carl reading: no summary saved yet, within a few minutes of its publish or
 * of its last edit, whichever is later.
 */
export function isCarlReading(
	topicPost: Pick<TopicPostResponse, "summary" | "publishedAt" | "editedAt">,
	nowMs: number,
): boolean {
	if (topicPost.summary || !topicPost.publishedAt) {
		return false
	}

	// the time since the later of the publish and the last edit, which a changed link sets. a device clock that runs
	// behind reads a recent publish as a little in the future
	const publishedAtMs = Date.parse(topicPost.publishedAt)
	const editedAtMs = topicPost.editedAt ? Date.parse(topicPost.editedAt) : publishedAtMs
	return Math.abs(nowMs - Math.max(publishedAtMs, editedAtMs)) < CARL_READING_MS
}

/**
 * Returns how long the page waits before a read of the Topic Post while Carl reads, by how many reads came before it.
 */
export function toCarlReadingPollDelayMs(completedPollCount: number): number {
	const lastPollDelayIndex = CARL_READING_POLL_DELAYS_MS.length - 1
	return CARL_READING_POLL_DELAYS_MS[Math.min(completedPollCount, lastPollDelayIndex)] ?? 0
}

/**
 * Returns the heading of a link Topic Post's author's note, such as lin's Take.
 */
export function toAuthorTakeLabel(username: string): string {
	return `${username}'s Take`
}
