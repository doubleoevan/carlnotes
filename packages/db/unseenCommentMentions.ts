// the cached read of a user's unseen Comment Mentions: its Redis key, the delete of the cached read, and the users
// whose cached reads a delete of Comments or an author's admin block changes
import { and, eq, gt, inArray, or, type SQL, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { deleteRedisKeys } from "./redis"
import { commentMentions, comments } from "./schema/social"

// Each user has two versions of the cached mention list.
const MENTION_PAGE_SIZE = 500

/**
 * The versioned reader stores its envelope separately from the plain arrays read by deployed servers.
 */
export function toUnseenCommentMentionsKey(userId: string, versioned = true): string {
	return versioned ? `versioned-unseen-comment-mentions:${userId}` : `unseen-comment-mentions:${userId}`
}

/**
 * Deletes the cached unseen Comment Mentions of each user, after a write that changes what their read returns.
 */
export async function clearUnseenCommentMentions(userIds: (string | null)[]): Promise<void> {
	// Bound both IDs and cache keys, including callers that collected several pages.
	const distinctIds = [...new Set(userIds)]
	for (let start = 0; start < distinctIds.length; start += MENTION_PAGE_SIZE) {
		const batch = distinctIds.slice(start, start + MENTION_PAGE_SIZE)
		const cacheKeys = batch.flatMap((userId) =>
			userId ? [toUnseenCommentMentionsKey(userId, false), toUnseenCommentMentionsKey(userId)] : [],
		)
		await deleteRedisKeys(...cacheKeys)
	}
}

/**
 * Returns the users that a Comment and its replies mention, whose cached reads a delete of the Comment changes.
 */
export function loadThreadMentionedUserIds(commentId: string): Promise<string[]> {
	return loadMentionedUserIds(or(eq(comments.id, commentId), eq(comments.parentCommentId, commentId)))
}

/**
 * Returns the users that an author's Comments mention, whose cached reads an admin block of the author changes.
 */
export function loadAuthorMentionPages(authorUserId: string): AsyncGenerator<string[]> {
	return loadMentionedUserIdPages(eq(comments.authorUserId, authorUserId))
}

/**
 * Returns the users that the Comments on a Topic, its Findings, its Podcast Episodes, and its Topic Posts mention,
 * whose cached reads the Topic's delete changes.
 */
export function loadTopicMentionedUserIds(topicId: string | string[]): Promise<string[]> {
	return loadMentionedUserIds(
		Array.isArray(topicId) ? inArray(comments.targetTopicId, topicId) : eq(comments.targetTopicId, topicId),
	)
}

/** Clear visibility-sensitive caches as each page arrives, while the comments still exist. */
export async function clearTopicUnseenCommentMentions(topicId: string): Promise<void> {
	const { mentionedUserId } = commentMentions
	let after: string | undefined
	while (true) {
		// Select each recipient once, even across different Comments.
		const rows: { userId: string }[] = await db
			.selectDistinct({ userId: mentionedUserId })
			.from(commentMentions)
			.innerJoin(comments, eq(comments.id, commentMentions.commentId))
			.where(and(eq(comments.targetTopicId, topicId), after === undefined ? undefined : gt(mentionedUserId, after)))
			.orderBy(mentionedUserId)
			.limit(MENTION_PAGE_SIZE)
		// Clear both cache versions before reading the next page.
		await clearUnseenCommentMentions(rows.map((row) => row.userId))
		if (rows.length < MENTION_PAGE_SIZE) {
			return
		}
		after = rows.at(-1)?.userId
	}
}

/**
 * Returns the users that the Comments on a Topic Post mention, whose cached reads the Topic Post's delete changes.
 */
export function loadTopicPostMentionedUserIds(topicPostId: string): Promise<string[]> {
	return loadMentionedUserIds(eq(comments.postId, topicPostId))
}

/**
 * Returns the users that the Comments on the Podcast Episodes mention, whose cached reads the Podcast Episodes'
 * removal changes.
 */
export function loadPodcastEpisodeMentionedUserIds(
	podcastEpisodeIds: string[],
	handle: DbHandle = db,
): Promise<string[]> {
	return loadMentionedUserIds(inArray(comments.podcastEpisodeId, podcastEpisodeIds), handle)
}

// the distinct users mentioned by the Comments that the filter keeps
async function loadMentionedUserIds(commentFilter: SQL | undefined, handle: DbHandle = db): Promise<string[]> {
	// Keep the array contract for deletes that must remember every affected user.
	const userIds = new Set<string>()
	for await (const page of loadMentionedUserIdPages(commentFilter, handle)) {
		for (const userId of page) {
			userIds.add(userId)
		}
	}
	return [...userIds]
}

// Seek along the mention primary key. Distinct recipient pages rescan the author's older comments.
async function* loadMentionedUserIdPages(
	commentFilter: SQL | undefined,
	handle: DbHandle = db,
): AsyncGenerator<string[]> {
	const { commentId, mentionedUserId } = commentMentions
	let after: SQL | undefined
	while (true) {
		// Read only the key pair needed for the next seek and this batch's cache clears.
		const rows = await handle
			.select({ commentId, mentionedUserId })
			.from(commentMentions)
			.innerJoin(comments, eq(comments.id, commentId))
			.where(and(commentFilter, after))
			.orderBy(commentId, mentionedUserId)
			.limit(MENTION_PAGE_SIZE)
		// Allow a recipient to be cleared again if a later comment mentions them too.
		const last = rows.at(-1)
		if (!last) {
			return
		}
		yield rows.map((row) => row.mentionedUserId)
		if (rows.length < MENTION_PAGE_SIZE) {
			return
		}
		// Seek on both sides of the join, including further mentions on the same Comment.
		after = sql`${comments.id} >= ${last.commentId} and (${commentId},${mentionedUserId}) > (${last.commentId},${last.mentionedUserId})`
	}
}
