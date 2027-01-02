// the attachment processing workflow

import { toWorkflowFailureReason } from "@carlnotes/contracts/scanFailure"
import { ATTACHMENT_NO_TEXT_REASON } from "@carlnotes/contracts/topics"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import { ATTACHMENT_STEP_RETRY_POLICY, ATTACHMENT_STEP_TIMEOUT_MS } from "@carlnotes/pipeline/stageTimeouts"
import { ApplicationFailure, proxyActivities } from "@temporalio/workflow"
import type * as activities from "./processAttachmentActivities"

// every step gets the same generous timeout and retries, for extraction and the per-chunk model calls
const { extractAttachmentText, summarizeChunk, finalizeAttachment, finalizeVerbatimAttachment, failAttachment } =
	proxyActivities<typeof activities>({
		startToCloseTimeout: ATTACHMENT_STEP_TIMEOUT_MS,
		retry: ATTACHMENT_STEP_RETRY_POLICY,
	})

// Allow a full model timeout and storage overhead without tying up the API during a release.
const chatSummaries = proxyActivities<typeof activities>({
	startToCloseTimeout: "10 minutes",
	retry: ATTACHMENT_STEP_RETRY_POLICY,
})

// Allow one paid description even if the worker loses the result.
const roomImages = proxyActivities<typeof activities>({
	startToCloseTimeout: ATTACHMENT_STEP_TIMEOUT_MS,
	retry: { maximumAttempts: 1 },
})

/** Recover a room image left pending by an interrupted API process. */
export async function recoverRoomImage(attachmentId: string): Promise<void> {
	try {
		await roomImages.describeStoredRoomImage(attachmentId)
	} catch {
		await chatSummaries.failRoomImage(attachmentId)
		throw ApplicationFailure.nonRetryable("Room image recovery failed", "RoomImageFailed")
	}
}

/** Resume a kept chat attachment by its durable row ID. The activity returns no private content. */
export async function summarizeChatAttachment(attachmentId: string, customerChat: CustomerChat | null): Promise<void> {
	try {
		await chatSummaries.writeChatAttachmentSummary(attachmentId, customerChat)
	} catch {
		await chatSummaries.failChatAttachmentSummary(attachmentId)
		throw ApplicationFailure.nonRetryable("Chat attachment summary failed", "ChatSummaryFailed")
	}
}

/** Processes an attachment end to end, compensating with a failed status and object cleanup on error. */
export async function processAttachment(attachmentId: string): Promise<void> {
	try {
		// extract the text, then either store it as written or summarize chunks and merge
		const { chunks, charCount, verbatimContext } = await extractAttachmentText(attachmentId)

		// table text and a short document were settled at extraction and are stored with no model call
		if (verbatimContext !== null) {
			await finalizeVerbatimAttachment(attachmentId, verbatimContext, charCount)
			return
		}
		const summaries = await Promise.all(chunks.map((chunkText) => summarizeChunk(attachmentId, chunkText)))
		await finalizeAttachment(attachmentId, summaries, charCount, chunks.length)
	} catch (error) {
		// only the known empty-file reason affects the message the owner sees
		const attachmentFailureReason =
			toWorkflowFailureReason(error) === ATTACHMENT_NO_TEXT_REASON
				? ATTACHMENT_NO_TEXT_REASON
				: "Attachment processing failed"
		await failAttachment(attachmentId, attachmentFailureReason)
		throw error
	}
}
