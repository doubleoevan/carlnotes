// a Topic Post's page for one reader: its card, its body, its reactions, its discussion, and what the reader may do

import { toTopicImageOrigin } from "@carlnotes/contracts/enums"
import { toReactionCount } from "@carlnotes/contracts/home"
import { type ImageRegenerationQuota, toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"
import { loadDiscussionRegenerationQuota } from "@carlnotes/db/quotas"
import { isAllowed } from "../authorization"
import { toTopicCountsFromRow } from "../counts/viewerCounts"
import { loadPageCommentThread } from "../social/pageCommentThread"
import { loadReactionSummary } from "../social/reactionRows"
import { loadEditorImageRegenerationQuota } from "../topic/imageEdits"
import { loadLinkTopicPostPreview } from "./linkTopicPosts"
import {
	isTopicPostPublic,
	loadTopicPostHtmlWithoutReportedImages,
	toTopicPostHtmlForReader,
} from "./topicPostBodyImages"
import { toTopicPostCard, toTopicPostTarget } from "./topicPostCards"
import { loadTopicPostDiscussion } from "./topicPostDiscussions"
import {
	canEditTopicPostImage,
	isTopicPostImageReported,
	loadTopicPostPendingEdit,
	type TopicPostRow,
} from "./topicPosts"

// what a Topic Post's page adds: the first page of its comment thread, and the site's origin before each body image's
// path, for a reader that loads the images from another origin
type TopicPostResponseOptions = { isCommentThreadIncluded?: boolean; siteUrl?: string }

/**
 * Returns a Topic Post's page for one reader: its card, its body, its reactions, and what the reader may do with it.
 * A read of a published post adds the first page of its comment thread.
 */
export async function toTopicPostResponse(
	userId: string | null,
	storedTopicPostRow: TopicPostRow,
	{ isCommentThreadIncluded = false, siteUrl }: TopicPostResponseOptions = {},
): Promise<TopicPostResponse> {
	// the caller's part in the Topic Post: its author, its Topic's owner, an admin, or an editor of its Topic. its author
	// reads the Topic Post with their unpublished edit
	const isAuthor = userId !== null && storedTopicPostRow.topicPost.authorUserId === userId
	const { topicPostRow, editedAt } = await loadReaderTopicPostRow(storedTopicPostRow, isAuthor)
	const { topicPost, topic } = topicPostRow
	const isTopicOwner = userId !== null && topic.ownerId === userId
	const [
		isAdmin,
		canPublish,
		canEditImage,
		isImageReported,
		discussion,
		reactions,
		commentThread,
		topicCountsResult,
		readerHtml,
		linkPreview,
	] = await Promise.all([
		isAllowed(userId, "admin:console"),
		isAllowed(userId, "topicPost:publish", topic),
		canEditTopicPostImage(userId, topicPostRow),
		isTopicPostImageReported(userId, topicPost),
		topicPost.publishedAt ? loadTopicPostDiscussion(topicPost.id) : null,
		loadReactionSummary(userId, toTopicPostTarget(topicPost.id)),
		// a draft has no thread
		isCommentThreadIncluded && topicPost.publishedAt
			? loadPageCommentThread({ userId, topic, target: { kind: "post", id: topicPost.id } })
			: undefined,
		// the Topic's viewers and subscribers, as its own page reads them, from the counts the post's row includes
		toTopicCountsFromRow(userId, { ...topic, ...topicPostRow.topicCounts }),
		// the body without the images the reader reported
		loadTopicPostHtmlWithoutReportedImages(userId, topicPostRow),
		// a link Topic Post's stored card
		loadLinkTopicPostPreview(topicPost),
	])

	// whoever may change the image reads their regenerations this month, where it came from, and its image prompt
	const imageRegenerationQuota = canEditImage && userId ? await loadEditorImageRegenerationQuota(userId) : null

	// whoever may publish on the Topic reads their discussion regenerations this month
	const discussionRegenerationQuota = canPublish ? await loadShownDiscussionRegenerationQuota(userId) : null

	// the card, the body at its version, and what the caller may do
	const topicPostCard = toTopicPostCard(topicPostRow, toReactionCount(reactions))
	return {
		...topicPostCard,
		image: isImageReported ? null : topicPostCard.image,
		html: toTopicPostHtmlForReader(readerHtml, { isSigned: !isTopicPostPublic(topicPostRow), siteUrl }),
		version: topicPost.version,
		editedAt,
		isTopicPublic: topic.visibility === "public",
		topicVisibility: topic.visibility,
		topicImage: toTopicImageUrlsOrNull(topic.id, topic.imageHash),
		topicCounts: topicCountsResult?.counts,
		viewerCount: topicPost.viewerCount,
		reactions,
		commentThread,
		// what the caller may do
		isTopicOwner,
		isAuthor,
		isEditable: isAuthor,
		canDelete: isAuthor || isAdmin || isTopicOwner,
		discussion,
		discussionRegenerationQuota,
		canEditImage,
		imageRegenerationQuota,
		imageOrigin: canEditImage ? toTopicImageOrigin(topicPost.imageOrigin) : null,
		imagePrompt: canEditImage ? topicPost.imagePrompt : null,
		canPublish,
		// a link Topic Post's card, and its Link Clicks for its author alone
		linkPreview,
		...(isAuthor && topicPost.kind === "link" ? { linkClickCount: topicPost.linkClickCount } : {}),
	}
}

// the discussion regenerations a user has used this month and their limit, the two counts a regenerate control reads
async function loadShownDiscussionRegenerationQuota(userId: string | null): Promise<ImageRegenerationQuota | null> {
	if (!userId) {
		return null
	}
	const { used, limit } = await loadDiscussionRegenerationQuota(userId)
	return { used, limit }
}

// a Topic Post with its author's unpublished edit and the time of that edit, which only its author's read loads, or
// as published with no edit time
async function loadReaderTopicPostRow(
	topicPostRow: TopicPostRow,
	isAuthor: boolean,
): Promise<{ topicPostRow: TopicPostRow; editedAt: string | null }> {
	const pendingEdit = isAuthor ? await loadTopicPostPendingEdit(topicPostRow.topicPost.id) : null
	if (!pendingEdit) {
		return { topicPostRow, editedAt: null }
	}
	return {
		topicPostRow: { ...topicPostRow, topicPost: { ...topicPostRow.topicPost, ...pendingEdit } },
		editedAt: topicPostRow.topicPost.updatedAt.toISOString(),
	}
}
