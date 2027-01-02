// the stored objects of Topic Posts: each post's image files, its body images' files, and each of its discussions' audio

import { TOPIC_POST_BODY_IMAGES_PATH, toTopicPostBodyImageIds } from "@carlnotes/contracts/topicPostBodyImages"
import { type DbHandle, db } from "@carlnotes/db"
import { topicPostDiscussions, topicPosts } from "@carlnotes/db/schema/topicPosts"
import { and, eq, gt, isNotNull, like, or, type SQL, sql } from "drizzle-orm"
import { toTopicPostImageObjectKeys } from "../topicImages/topicImageFiles"
import { toTopicPostBodyImageObjectKeys } from "./topicPostBodyImageFiles"

const POST_OBJECT_PAGE_SIZE = 100

// whose Topic Posts: one post, every post on a Topic, or every post an author wrote
export type TopicPostObjectKeyFilter = { topicPostId: string } | { topicId: string } | { authorUserId: string }

/**
 * Returns the object keys of the Topic Posts a filter names: their image files, the files of the body images their saved
 * bodies show, and their discussions' audio. An upload no body shows is already pending deletion.
 */
export async function loadTopicPostObjectKeys(
	filter: TopicPostObjectKeyFilter,
	handle: DbHandle = db,
): Promise<string[]> {
	// Keep the cover keys ahead of all body images, even across page boundaries.
	const isTopicPostNamed = toTopicPostCondition(filter)
	const coverKeys: string[] = []
	const bodyKeys: string[] = []
	let lastPostId: string | undefined
	const publishedAndPendingHtml = sql<string>`${topicPosts.html} || coalesce(${topicPosts.pendingEdit} ->> 'html', '')`
	const hasBodyImage = like(publishedAndPendingHtml, `%${TOPIC_POST_BODY_IMAGES_PATH}/%`)
	const bodyImageHtml = sql<string | null>`case when ${hasBodyImage} then ${publishedAndPendingHtml} end`

	// Read the body only when either version contains an image.
	do {
		const page = await handle
			.select({ id: topicPosts.id, imageHash: topicPosts.imageHash, html: bodyImageHtml })
			.from(topicPosts)
			.where(
				and(
					isTopicPostNamed,
					or(isNotNull(topicPosts.imageHash), hasBodyImage),
					lastPostId === undefined ? undefined : gt(topicPosts.id, lastPostId),
				),
			)
			.orderBy(topicPosts.id)
			.limit(POST_OBJECT_PAGE_SIZE)
		// Retain only keys when advancing to the next page.
		for (const { id, imageHash, html } of page) {
			if (imageHash) {
				coverKeys.push(...toTopicPostImageObjectKeys(id, imageHash))
			}
			for (const imageId of toTopicPostBodyImageIds(html ?? "", id)) {
				bodyKeys.push(...toTopicPostBodyImageObjectKeys(id, imageId))
			}
		}
		// Stop after a short page.
		lastPostId = page.length === POST_OBJECT_PAGE_SIZE ? page.at(-1)?.id : undefined
	} while (lastPostId !== undefined)

	const audioKeys = await loadDiscussionAudioKeys(isTopicPostNamed, handle)
	return [...coverKeys, ...bodyKeys, ...audioKeys]
}

async function loadDiscussionAudioKeys(isTopicPostNamed: SQL, handle: DbHandle): Promise<string[]> {
	// Read recordings on the same handle so an account close keeps its transaction.
	const audioKeys: string[] = []
	let lastDiscussionId: string | undefined
	do {
		const page = await handle
			.select({ audioKey: topicPostDiscussions.audioKey, id: topicPostDiscussions.id })
			.from(topicPostDiscussions)
			.innerJoin(topicPosts, eq(topicPosts.id, topicPostDiscussions.topicPostId))
			// Skip discussions already read, including other recordings of the same post.
			.where(
				and(
					isTopicPostNamed,
					isNotNull(topicPostDiscussions.audioKey),
					lastDiscussionId === undefined ? undefined : gt(topicPostDiscussions.id, lastDiscussionId),
				),
			)
			.orderBy(topicPostDiscussions.id)
			.limit(POST_OBJECT_PAGE_SIZE)
		audioKeys.push(...page.flatMap(({ audioKey }) => (audioKey ? [audioKey] : [])))
		lastDiscussionId = page.length === POST_OBJECT_PAGE_SIZE ? page.at(-1)?.id : undefined
	} while (lastDiscussionId !== undefined)
	return audioKeys
}

// the condition on the posts table that a filter names
function toTopicPostCondition(filter: TopicPostObjectKeyFilter): SQL {
	// one post, then a topic's posts, then an author's
	if ("topicPostId" in filter) {
		return eq(topicPosts.id, filter.topicPostId)
	}
	if ("topicId" in filter) {
		return eq(topicPosts.topicId, filter.topicId)
	}
	return eq(topicPosts.authorUserId, filter.authorUserId)
}
