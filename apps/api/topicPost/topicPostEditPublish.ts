// the publish of a published Topic Post's unpublished edit, which its readers see from then on

import { toHtmlText } from "@carlnotes/contracts/text"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { startTopicPostSummaryWorkflow } from "@carlnotes/pipeline/temporalClient"
import { trackEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import type { Context } from "hono"
import { trackBackgroundWork } from "../backgroundWork"
import type { AppEnv } from "../currentUser"
import { purgeTopicPostBodyImagesAtEdge } from "./topicPostBodyImages"
import { toTopicPostResponse } from "./topicPostResponse"
import { toPublishedEditRejection } from "./topicPostSaveChecks"
import { type AuthoredTopicPostRow, loadTopicPostRow, toTopicPostEventProperties } from "./topicPosts"
import { publishTopicPostEdit } from "./topicPostWrites"

// the author, and the published Topic Post with its unpublished edit
type RespondWithTopicPostEditPublishOptions = { userId: string; topicPostRow: AuthoredTopicPostRow }

/**
 * Starts a workflow after a write that already stands. A failed start is reported and blocks nothing.
 */
export function startTopicPostWorkflowBestEffort(startWorkflow: () => Promise<void>, topicPostId: string): void {
	trackBackgroundWork(
		startWorkflow().catch((error: unknown) =>
			reportError(error, "api-route", { topicPostId, step: "topic-post-workflow-start" }),
		),
	)
}

/**
 * Publishes a Topic Post's unpublished edit once it is complete and its changed texts pass the moderation, and
 * responds with the Topic Post as it now reads. A Topic Post saved again since the check is a conflict.
 */
export async function respondWithTopicPostEditPublish(
	context: Context<AppEnv>,
	{ userId, topicPostRow }: RespondWithTopicPostEditPublishOptions,
): Promise<Response> {
	// a Topic Post with no unpublished edit has nothing left to publish and returns as it reads
	const { topicPost } = topicPostRow
	const { pendingEdit } = topicPost
	if (!pendingEdit) {
		return context.json(await toTopicPostResponse(userId, topicPostRow))
	}

	// the edit keeps its title and its words, and its changed texts and a changed link's page are checked
	const publishedEditRejection = await toPublishedEditRejection(context, {
		userId,
		topicPost,
		linkFields: { kind: topicPost.kind, linkUrl: pendingEdit.linkUrl },
		title: pendingEdit.title,
		html: pendingEdit.html,
		wordCount: pendingEdit.wordCount,
	})
	if (publishedEditRejection) {
		return publishedEditRejection
	}

	// publish the edit that was checked. a newer save is a conflict
	const droppedImageIds = await publishTopicPostEdit({ ...topicPost, pendingEdit })
	const publishedTopicPostRow = await loadTopicPostRow(topicPost.id)
	if (!publishedTopicPostRow) {
		return context.json({ error: "not found" }, 404)
	}
	if (!droppedImageIds) {
		return context.json({ error: "conflict", version: publishedTopicPostRow.topicPost.version }, 409)
	}

	// a changed title, text, or link has its summary written again in the background, after a changed link takes its
	// new page's image. an edit of the formatting alone changes none
	const isTextOrLinkChanged =
		pendingEdit.title !== topicPost.title ||
		toHtmlText(pendingEdit.html) !== toHtmlText(topicPost.html) ||
		pendingEdit.linkUrl !== topicPost.linkUrl

	// Hand the old preview hash to the worker while keeping both links out of workflow history.
	if (isTextOrLinkChanged) {
		const previousPreviewHash =
			pendingEdit.linkUrl &&
			pendingEdit.linkUrl !== topicPost.linkUrl &&
			(topicPost.imageOrigin === "linkPreview" || topicPost.imageOrigin === null)
				? topicPost.imageHash
				: null
		// Dispatch a distinct job for each published link change.
		startTopicPostWorkflowBestEffort(
			() =>
				previousPreviewHash
					? startTopicPostSummaryWorkflow(topicPost.id, {
							previousImageHash: previousPreviewHash,
							version: topicPost.version + 1,
						})
					: startTopicPostSummaryWorkflow(topicPost.id),
			topicPost.id,
		)
	}

	// a dropped image leaves the edge, the edit is reported by its ids, and the visitor pages that show the Topic Post
	// leave the cache
	if (droppedImageIds.length > 0) {
		await purgeTopicPostBodyImagesAtEdge(topicPostRow)
	}
	trackEvent("social_topic_post_edit", userId, toTopicPostEventProperties(context, userId, topicPostRow))
	await clearVisitorPagesOfTopic(topicPost.topicId)

	// return the Topic Post as it now reads
	return context.json(await toTopicPostResponse(userId, publishedTopicPostRow))
}
