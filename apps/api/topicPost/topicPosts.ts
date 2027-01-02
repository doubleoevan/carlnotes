// one Topic Post as it reads: the row a page and a write read, the rows its access checks read, and who may read and
// write it

import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { TOPIC_POST_BODY_IMAGES_PATH } from "@carlnotes/contracts/topicPostBodyImages"
// the tables, the gate, and the readers the rows join
import { db } from "@carlnotes/db"
import { memoizeRowsById } from "@carlnotes/db/requestMemo"
import { type TopicPostPendingEdit, topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { isImageReportedByUser } from "@carlnotes/db/topicImages"
import { namedTopicColumns } from "@carlnotes/db/topicPermissions"
import { eq, getTableColumns, sql } from "drizzle-orm"
// the gate and the event properties
import type { Context } from "hono"
import { isAllowed } from "../authorization"
import { type AnalyticsProperties, type AppEnv, toAnalyticsProperties } from "../currentUser"

// every Topic Post column but its unpublished edit, which only its author's reads load
const { pendingEdit: _pendingEdit, ...topicPostColumns } = getTableColumns(topicPosts)

// what a Topic Post's read joins: the post, its Topic's gate columns, name, and image, and its author's identity
export const topicPostRowColumns = {
	topicPost: topicPostColumns,
	topic: { ...namedTopicColumns, imageHash: topics.imageHash },
	author: { userId: users.id, username: users.username, avatarSource: users.avatarSource, avatarKey: users.avatarKey },
}

// what one Topic Post's read joins beyond a card's: its author's provider photo, which the post's card and head draw,
// its Topic's saved counts, which the post's page shows, and the id of its Topic's explainer Topic Post
const topicPostPageRowColumns = {
	...topicPostRowColumns,
	author: { ...topicPostRowColumns.author, image: users.image },
	topicCounts: { viewerCount: topics.viewerCount, subscriberCount: topics.subscriberCount },
	explainerTopicPostId: topics.explainerTopicPostId,
}

// a Topic Post with its Topic, its author, and its Topic's saved counts
export type TopicPostRow = Awaited<ReturnType<typeof loadTopicPostRow>> & {}

// a Topic Post as its author's write reads it, with its unpublished edit
export type AuthoredTopicPostRow = TopicPostRow & {
	topicPost: TopicPostRow["topicPost"] & { pendingEdit: TopicPostPendingEdit | null }
}

/**
 * Loads a Topic Post with its Topic and its author, or null for none.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the row's type is the join's generated type, which TopicPostRow names
export async function loadTopicPostRow(topicPostId: string) {
	// the post, its Topic with its saved counts, and its author in one read, once in a request that only reads
	const topicPostRowById = await memoizeRowsById("topic-post-rows", [topicPostId], async () => {
		// the post's row by its id
		const topicPostRows = await db
			.select(topicPostPageRowColumns)
			.from(topicPosts)
			.innerJoin(topics, eq(topics.id, topicPosts.topicId))
			.innerJoin(users, eq(users.id, topicPosts.authorUserId))
			.where(eq(topicPosts.id, topicPostId))
		return new Map(topicPostRows.map((topicPostRow) => [topicPostRow.topicPost.id, topicPostRow]))
	})

	// the post's row, or null for none
	return topicPostRowById.get(topicPostId) ?? null
}

// what a read check needs of a Topic Post: whether it is published, its author, and its Topic
export type TopicPostAccessRow = {
	topicPost: Pick<TopicPostRow["topicPost"], "publishedAt" | "authorUserId">
	topic: TopicPostRow["topic"]
}

/**
 * Loads what a counts read, a view count check, and an image file read of a Topic Post check, without its body:
 * whether it is published, its author, its saved viewer count, its image's hash, and its Topic. Returns null for no
 * such post.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the row's type is the join's generated type
export async function loadTopicPostAccessRow(topicPostId: string) {
	// the post's access columns and its Topic in one read, with no body
	const accessRowColumns = {
		topicPost: {
			kind: topicPosts.kind,
			publishedAt: topicPosts.publishedAt,
			authorUserId: topicPosts.authorUserId,
			viewerCount: topicPosts.viewerCount,
			imageHash: topicPosts.imageHash,
		},
		topic: topicPostRowColumns.topic,
	}
	const [accessRow] = await db
		.select(accessRowColumns)
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(eq(topicPosts.id, topicPostId))
	return accessRow ?? null
}

// what a read of one body image checks, without the post's body
export type TopicPostBodyImageAccessRow = Awaited<ReturnType<typeof loadTopicPostBodyImageAccessRow>> & {}

/**
 * Loads what a read of one body image checks, without the post's body: the post's access columns, its Topic, and
 * whether its saved body names the image by its path.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the row's type is the join's generated type
export async function loadTopicPostBodyImageAccessRow(topicPostId: string, imageId: string) {
	// the post and its Topic in one read, with the body searched in the database for the image's path
	const imagePath = `${TOPIC_POST_BODY_IMAGES_PATH}/${topicPostId}/${imageId}/`
	const [accessRow] = await db
		.select({
			topicPost: { publishedAt: topicPosts.publishedAt, authorUserId: topicPosts.authorUserId },
			topic: topicPostRowColumns.topic,
			isImageSaved: sql<boolean>`position(${imagePath} in ${topicPosts.html}) > 0`,
		})
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(eq(topicPosts.id, topicPostId))
	return accessRow ?? null
}

/**
 * Returns whether the user may read a Topic Post. A draft is its author's alone, and a published one is read by
 * whoever may open its Topic. An author who can't open an inspection any more
 * can't read a draft on the inspection either.
 */
export async function canReadTopicPost(userId: string | null, topicPostRow: TopicPostAccessRow): Promise<boolean> {
	const { topicPost, topic } = topicPostRow
	if (!topicPost.publishedAt && (topicPost.authorUserId !== userId || !isInspectionTopic(topic))) {
		return topicPost.authorUserId === userId
	}
	return isAllowed(userId, "topic:view", topic)
}

/**
 * Loads a Topic Post for a write by its author, who must still be one of its Topic's editors, with its unpublished
 * edit. Returns null for anyone else.
 */
export async function loadAuthoredTopicPost(
	userId: string | null,
	topicPostId: string,
): Promise<AuthoredTopicPostRow | null> {
	// load the Topic Post's row, and stop for anyone but its author
	const topicPostRow = await loadTopicPostRow(topicPostId)
	if (!userId || !topicPostRow || topicPostRow.topicPost.authorUserId !== userId) {
		return null
	}

	// the author may still publish on the Topic, and the unpublished edit is read beside the check
	const [canPublish, pendingEdit] = await Promise.all([
		isAllowed(userId, "topicPost:publish", topicPostRow.topic),
		loadTopicPostPendingEdit(topicPostId),
	])
	return canPublish ? { ...topicPostRow, topicPost: { ...topicPostRow.topicPost, pendingEdit } } : null
}

/**
 * Loads a Topic Post's unpublished edit, which only its author reads, or null for none.
 */
export async function loadTopicPostPendingEdit(topicPostId: string): Promise<TopicPostPendingEdit | null> {
	const [pendingEditRow] = await db
		.select({ pendingEdit: topicPosts.pendingEdit })
		.from(topicPosts)
		.where(eq(topicPosts.id, topicPostId))
	return pendingEditRow?.pendingEdit ?? null
}

/**
 * Returns whether the user may change a Topic Post's image: its author, and whoever may edit its Topic, while they may
 * still read the post.
 */
export async function canEditTopicPostImage(userId: string | null, topicPostRow: TopicPostRow): Promise<boolean> {
	// a user who may no longer read the post changes nothing of it
	if (userId === null || !(await canReadTopicPost(userId, topicPostRow))) {
		return false
	}
	return topicPostRow.topicPost.authorUserId === userId || isAllowed(userId, "topicPost:editImage", topicPostRow.topic)
}

/**
 * Returns whether the reader reported the post's image since it last changed. A reader who did no longer sees it until
 * it changes.
 */
export async function isTopicPostImageReported(
	userId: string | null,
	topicPost: Pick<TopicPostRow["topicPost"], "id" | "imageHash" | "imageUpdatedAt">,
): Promise<boolean> {
	if (userId === null || topicPost.imageHash === null) {
		return false
	}
	return isImageReportedByUser({
		userId,
		subjectKind: "topicPostImage",
		subjectId: topicPost.id,
		changedAt: topicPost.imageUpdatedAt,
	})
}

/**
 * Returns a Topic Post write's event properties: the Topic Post's id, its Topic's id, and whether the user owns the
 * Topic.
 */
export function toTopicPostEventProperties(
	context: Context<AppEnv>,
	userId: string,
	{ topicPost, topic }: Pick<TopicPostRow, "topicPost" | "topic">,
): AnalyticsProperties & { objectId: string; topicId: string; isOwner: boolean } {
	return {
		...toAnalyticsProperties(context),
		objectId: topicPost.id,
		topicId: topic.id,
		isOwner: topic.ownerId === userId,
	}
}
