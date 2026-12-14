// a Topic Post's writes: a save at the version its editor opened at, the publish, the publish of an edit, a draft's
// create, and the delete

import { db } from "@carlnotes/db"
import { releaseHomeOrder } from "@carlnotes/db/homeOrder"
import { releaseTopicPostProfileOrder } from "@carlnotes/db/profileOrder"
import { type TopicPostPendingEdit, topicPosts } from "@carlnotes/db/schema/topicPosts"
import { recordPendingObjectDeletions } from "@carlnotes/db/store"
import { clearUnseenCommentMentions, loadTopicPostMentionedUserIds } from "@carlnotes/db/unseenCommentMentions"
import { addViewer } from "@carlnotes/db/viewerCounts"
import { loadTopicPostObjectKeys } from "@carlnotes/pipeline/topicPosts/topicPostObjectKeys"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { and, eq, isNull, sql } from "drizzle-orm"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import type { TopicPostLinkFields } from "./linkTopicPosts"
import { settleTopicPostBodyImages } from "./topicPostBodyImages"
import type { AuthoredTopicPostRow } from "./topicPosts"

// what a save writes: the Topic Post as it was read, its kind and link, its cleaned title and body, the body's word
// count, and the version its editor opened at
type SaveTopicPostOptions = {
	topicPost: Pick<AuthoredTopicPostRow["topicPost"], "id" | "publishedAt" | "html" | "pendingEdit">
	linkFields: TopicPostLinkFields
	title: string
	html: string
	wordCount: number
	version: number
}

// a save's outcome: the new version and the ids of the body images the save dropped, or the stored version if a newer
// save holds the post
type SaveTopicPostOutcome =
	| { status: "saved"; version: number; droppedImageIds: string[] }
	| { status: "conflict"; version: number }

/**
 * Writes a draft's title and body, or a published Topic Post's unpublished edit, at the version its editor opened at,
 * and settles the body's images on the same transaction. Returns the new version and the dropped images, or the stored
 * version if a newer save holds the Topic Post.
 */
export async function saveTopicPost({
	topicPost,
	linkFields,
	title,
	html,
	wordCount,
	version,
}: SaveTopicPostOptions): Promise<SaveTopicPostOutcome> {
	// the write holds only while the stored version is the one the editor opened at, and a draft's write only while
	// the Topic Post is still a draft. a published Topic Post keeps what its readers see and saves the edit beside it
	const isDraftFilter = topicPost.publishedAt ? undefined : isNull(topicPosts.publishedAt)
	const savedFields = topicPost.publishedAt
		? { pendingEdit: { title, html, wordCount, linkUrl: linkFields.linkUrl } }
		: { ...linkFields, title, html, wordCount }

	// the conditional write, then the body's images settled in the same transaction
	const savedOutcome = await db.transaction(async (transaction) => {
		const [savedRow] = await transaction
			.update(topicPosts)
			.set({ ...savedFields, version: sql`${topicPosts.version} + 1` })
			.where(and(eq(topicPosts.id, topicPost.id), eq(topicPosts.version, version), isDraftFilter))
			.returning({ version: topicPosts.version })

		// a stale version or a Topic Post published since writes nothing
		if (!savedRow) {
			return null
		}

		// the images the save names keep their files, and the ones it dropped are queued for deletion. a published Topic
		// Post's own images stay while its readers see them
		const publishedHtml = topicPost.publishedAt ? topicPost.html : ""
		const droppedImageIds = await settleTopicPostBodyImages({
			topicPostId: topicPost.id,
			previousHtml: (topicPost.pendingEdit?.html ?? topicPost.html) + publishedHtml,
			savedHtml: html + publishedHtml,
			handle: transaction,
		})
		return { status: "saved" as const, version: savedRow.version, droppedImageIds }
	})
	if (savedOutcome) {
		return savedOutcome
	}

	// the version moved, so name the stored one
	const [storedRow] = await db
		.select({ version: topicPosts.version })
		.from(topicPosts)
		.where(eq(topicPosts.id, topicPost.id))
	return { status: "conflict", version: storedRow?.version ?? version }
}

/**
 * Publishes a draft at the version that was checked, counts its author among its viewers, and returns whether this
 * request published it. A Topic Post that is already published, or that was saved again since, stays as it is.
 */
export async function publishTopicPost(topicPostId: string, version: number): Promise<boolean> {
	const [publishedRow] = await db
		.update(topicPosts)
		.set({ publishedAt: new Date() })
		.where(and(eq(topicPosts.id, topicPostId), eq(topicPosts.version, version), isNull(topicPosts.publishedAt)))
		.returning({ authorUserId: topicPosts.authorUserId })

	// count the author as the Topic Post's first viewer, clear the author's own news, and return whether this request
	// published it
	if (publishedRow) {
		void addViewer({ kind: "topicPost", id: topicPostId }, toUserViewerElement(publishedRow.authorUserId))
		await clearOwnTopicUpdates(publishedRow.authorUserId)
	}
	return publishedRow !== undefined
}

/**
 * Publishes a Topic Post's unpublished edit at the version that was checked and settles the body's images on the same
 * transaction. Returns the ids of the body images the edit dropped, or null if the Topic Post was saved again since.
 */
export async function publishTopicPostEdit(
	topicPost: Pick<AuthoredTopicPostRow["topicPost"], "id" | "html" | "version"> & { pendingEdit: TopicPostPendingEdit },
): Promise<string[] | null> {
	const { pendingEdit } = topicPost
	return db.transaction(async (transaction) => {
		// publish the edit at the checked version. a changed link clears its word count and summary, and an image from
		// the old page loses its origin
		const isSameLinkUrl = sql`${topicPosts.linkUrl} is not distinct from ${pendingEdit.linkUrl}`
		const [publishedRow] = await transaction
			.update(topicPosts)
			.set({
				...pendingEdit,
				linkWordCount: sql`case when ${isSameLinkUrl} then ${topicPosts.linkWordCount} end`,
				summary: sql`case when ${isSameLinkUrl} then ${topicPosts.summary} end`,
				imageOrigin: sql`case when ${isSameLinkUrl} or ${topicPosts.imageOrigin} <> 'linkPreview' then ${topicPosts.imageOrigin} end`,
				pendingEdit: null,
				editedAt: new Date(),
				version: sql`${topicPosts.version} + 1`,
			})
			.where(and(eq(topicPosts.id, topicPost.id), eq(topicPosts.version, topicPost.version)))
			.returning({ id: topicPosts.id })
		if (!publishedRow) {
			return null
		}

		// the images that only the published body named are queued for deletion
		return settleTopicPostBodyImages({
			topicPostId: topicPost.id,
			previousHtml: topicPost.html + pendingEdit.html,
			savedHtml: pendingEdit.html,
			handle: transaction,
		})
	})
}

/**
 * Creates a draft on a Topic for its author and returns its id.
 */
export async function createTopicPostDraft(topicId: string, authorUserId: string): Promise<string> {
	const [createdRow] = await db.insert(topicPosts).values({ topicId, authorUserId }).returning({ id: topicPosts.id })
	if (!createdRow) {
		throw new Error("the topic post draft was not created")
	}
	return createdRow.id
}

/**
 * Deletes a Topic Post, which takes its Comments, its reactions, and its discussions with it, and schedules its image's
 * files and its discussions' audio for deletion. A featured post leaves the home's featured items and its author's featured profile items,
 * each user its Comments mention reads their unseen Comment Mentions again, and its author reads their own news again.
 */
export async function deleteTopicPost(topicPostId: string): Promise<void> {
	// the users that the post's Comments mention, read while the Comments exist
	const mentionedUserIds = await loadTopicPostMentionedUserIds(topicPostId)
	const deletedRows = await db.transaction(async (transaction) => {
		// the keys first. the delete takes the rows that name them
		const objectKeys = await loadTopicPostObjectKeys({ topicPostId }, transaction)

		// close the gap a featured post leaves in each order
		await releaseHomeOrder({ table: topicPosts, id: topicPostId, handle: transaction })
		await releaseTopicPostProfileOrder(topicPostId, transaction)

		// delete the row with its author, and queue its files
		const deletedTopicPostRows = await transaction
			.delete(topicPosts)
			.where(eq(topicPosts.id, topicPostId))
			.returning({ authorUserId: topicPosts.authorUserId })
		await recordPendingObjectDeletions({ handle: transaction, objectKeys, nextTryAt: new Date() })
		return deletedTopicPostRows
	})

	// the deleted Comments' mentions leave each mentioned user's cached read, and the post leaves its author's own news
	await clearUnseenCommentMentions(mentionedUserIds)
	await Promise.all(deletedRows.map((deletedRow) => clearOwnTopicUpdates(deletedRow.authorUserId)))
}
