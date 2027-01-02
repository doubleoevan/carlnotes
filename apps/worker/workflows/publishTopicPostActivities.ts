// Topic Post publish activities: the summary's write, the starts of the image's render and of the first discussion,
// and the explainer Topic Post. these activities run in the worker process, not the sandbox

import { isBudgetRejection } from "@carlnotes/models/models"
import { startTopicPostSummaryWorkflow } from "@carlnotes/pipeline/temporalClient"
import { prepareLinkTopicPostImage } from "@carlnotes/pipeline/topicPosts/linkTopicPostImage"
import { startTopicPostPublishDiscussion } from "@carlnotes/pipeline/topicPosts/topicPostDiscussions"
import { startTopicPostCreateImageRender } from "@carlnotes/pipeline/topicPosts/topicPostImageRenders"
import { writeStoredTopicPostSummary } from "@carlnotes/pipeline/topicPosts/topicPostSummaries"
import { ApplicationFailure, activityInfo } from "@temporalio/activity"

/** Resolve the stored link and moderate the image before the summary. */
export async function prepareTopicPostPreview(topicPostId: string, previousImageHash?: string): Promise<void> {
	// Reuse one fallback render across activity retries for this link change.
	await prepareLinkTopicPostImage(topicPostId, previousImageHash, activityInfo().workflowExecution?.runId)
}

/** Keep one summary timer per post across several link edits. */
export async function queueTopicPostSummary(topicPostId: string): Promise<void> {
	await startTopicPostSummaryWorkflow(topicPostId)
}

export { saveExplainerTopicPost } from "@carlnotes/pipeline/topicPosts/explainerTopicPost"

/**
 * Starts the render that draws a published Topic Post its first image, billed to its author. The render runs as its
 * own workflow, and a post that already has an image starts none.
 */
export async function startTopicPostImageRender(topicPostId: string): Promise<void> {
	await startTopicPostCreateImageRender(topicPostId)
}

/**
 * Starts a published Topic Post's first discussion, billed to its author. A post that is gone, and one that already
 * has a discussion, starts none.
 */
export async function startTopicPostPublishDiscussionActivity(topicPostId: string): Promise<void> {
	await startTopicPostPublishDiscussion(topicPostId)
}

/**
 * Writes and stores a published Topic Post's summary, billed to its author. A spent budget fails for good.
 */
export async function writeTopicPostSummary(topicPostId: string): Promise<void> {
	try {
		await writeStoredTopicPostSummary(topicPostId)
	} catch (error) {
		// a spent budget is final until the month resets
		if (isBudgetRejection(error)) {
			throw ApplicationFailure.nonRetryable("the author's budget is spent", "BudgetSpent")
		}
		throw error
	}
}
