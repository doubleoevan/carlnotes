// attachment processing activities: the I/O steps the workflow calls. they run in the worker process, not the sandbox,
// and a file's text is extracted in a child process of the worker

import { clipAttachmentText } from "@carlnotes/contracts/chat"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { MAX_ATTACHMENT_CONTEXT_CHARS } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { toTeamHoldsTopicFilter } from "@carlnotes/db/contentFilters"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import { openProtectedFile } from "@carlnotes/db/protectedFiles"
import { chatAttachments, chatRoomAttachments } from "@carlnotes/db/schema/chat"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import { deleteStoredObject, getAttachmentBytes, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { scanTopicFilter } from "@carlnotes/db/topicKindFilters"
import { canReadTopicMemories } from "@carlnotes/db/topicMemorySelection"
import { loadOrProvisionTopicOwnerLiteLLMKey, loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { generateAttachmentContext, generateImageContext } from "@carlnotes/pipeline/attach"
import { AttachmentValidationError, isImageAttachmentType } from "@carlnotes/pipeline/attachContentType"
import {
	AttachmentExtractionLimitError,
	type ExtractedAttachment,
	extractTopicAttachment,
	toExtractedAttachment,
} from "@carlnotes/pipeline/attachExtraction"
import { toDataUrl } from "@carlnotes/server/dataUrl"
import { ApplicationFailure } from "@temporalio/activity"
import { and, eq } from "drizzle-orm"

// Restrict recovery writes to a pending image, including after a concurrent delete.
function pendingRoomImage(attachmentId: string) {
	return and(
		eq(chatRoomAttachments.id, attachmentId),
		eq(chatRoomAttachments.kind, "image"),
		eq(chatRoomAttachments.status, "pending"),
	)
}

/** Keep the shared original available when its missing description cannot be recovered. */
export async function failRoomImage(attachmentId: string) {
	await db.update(chatRoomAttachments).set({ status: "failed" }).where(pendingRoomImage(attachmentId))
}

// Require live membership. Never switch an Inspection to a different payer on retry.
async function canRecoverRoomImage(teamId: string, userId: string, topicId: string | null) {
	const [membership] = await db
		.select({ id: teamMembers.userId })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
	if (!membership || topicId === null) {
		return Boolean(membership)
	}

	// Skip Inspection Topics when the original model and payer are unknown.
	const [topic] = await db
		.select({ id: topics.id })
		.from(topics)
		.where(and(eq(topics.id, topicId), scanTopicFilter, toTeamHoldsTopicFilter(teamId, topicId)))
	return Boolean(topic)
}

/** Describe an abandoned image from its private object without sending it through workflow history. */
export async function describeStoredRoomImage(attachmentId: string) {
	const filter = pendingRoomImage(attachmentId)
	const [row] = await db
		.select({
			teamId: chatRoomAttachments.teamId,
			topicId: chatRoomAttachments.topicId,
			userId: chatRoomAttachments.uploaderUserId,
			objectKey: chatRoomAttachments.objectKey,
			contentType: chatRoomAttachments.contentType,
		})
		.from(chatRoomAttachments)
		.where(filter)
	if (!row) {
		return
	}

	// Verify the uploader before loading bytes or resolving the model key.
	const { teamId, topicId, userId, objectKey, contentType } = row
	if (!objectKey || !userId || !(await canRecoverRoomImage(teamId, userId, topicId))) {
		return failRoomImage(attachmentId)
	}

	// Recheck access before publishing and keep service error details out of history.
	try {
		const image = toDataUrl(contentType ?? "image/png", await getAttachmentBytes(objectKey))
		const context = clipAttachmentText(await generateImageContext(image, await loadOrProvisionUserLiteLLMKey(userId)))
		if (!(await canRecoverRoomImage(teamId, userId, topicId))) {
			return failRoomImage(attachmentId)
		}

		// Never replace a completed or failed description.
		await db.update(chatRoomAttachments).set({ context, status: "ready" }).where(filter)
	} catch {
		throw new Error("Room image description failed")
	}
}

// Keep retries and concurrent deletions from restoring a completed or removed attachment.
function pendingChatAttachment(attachmentId: string) {
	return and(
		eq(chatAttachments.id, attachmentId),
		eq(chatAttachments.isKept, true),
		eq(chatAttachments.status, "pending"),
	)
}

// Recheck the current grant before a paid call and before publishing its result.
async function canSummarizeChatAttachment(
	row: typeof chatAttachments.$inferSelect,
	customer: CustomerChat | null,
): Promise<boolean> {
	const [topic] = await db
		.select({
			id: topics.id,
			ownerId: topics.ownerId,
			teamId: topics.teamId,
			visibility: topics.visibility,
			topicKind: topics.topicKind,
			inspectionKind: topics.inspectionKind,
		})
		.from(topics)
		.where(eq(topics.id, row.topicId))
	// Refuse work on a removed Topic.
	if (!topic) {
		return false
	}
	// Require the payer and the Inspection kind pinned on the original turn.
	if (
		customer &&
		(customer.ownerId !== topic.ownerId ||
			customer.topicId !== topic.id ||
			customer.inspectionKind !== topic.inspectionKind)
	) {
		return false
	}
	// Use the live grant for the appropriate Topic type.
	return isInspectionTopic(topic)
		? isAllowed(row.userId, "topic:view", topic)
		: canReadTopicMemories({ topicId: topic.id, userId: row.userId })
}

/** Summarize only a pending attachment and keep document text and model output out of workflow history. */
export async function writeChatAttachmentSummary(attachmentId: string, customer: CustomerChat | null): Promise<void> {
	const filter = pendingChatAttachment(attachmentId)
	const [row] = await db.select().from(chatAttachments).where(filter)
	if (!row) {
		return
	}
	try {
		// Resolve secrets in the worker and read the existing encrypted extract or uploaded image.
		if (!(await canSummarizeChatAttachment(row, customer))) {
			return failChatAttachmentSummary(attachmentId)
		}
		const route = customer ?? (await loadOrProvisionUserLiteLLMKey(row.userId))
		// Reuse the extracted words or load the image by its private key.
		const context =
			row.kind === "image" && row.objectKey
				? await generateImageContext(
						toDataUrl(row.contentType ?? "image/png", await getAttachmentBytes(row.objectKey)),
						route,
					)
				: await generateAttachmentContext(row.rawText ?? "", route)

		// Discard a document's extract after use. A text attachment retains its original words.
		if (!(await canSummarizeChatAttachment(row, customer))) {
			return failChatAttachmentSummary(attachmentId)
		}
		// Commit only if this attachment still exists and needs a summary.
		await db
			.update(chatAttachments)
			.set({ context, rawText: row.kind === "text" ? row.rawText : null, status: "ready" })
			.where(filter)
	} catch {
		throw new Error("Chat attachment processing failed")
	}
}

/** Discard failed uploads only if their pending rows still exist. */
export async function failChatAttachmentSummary(attachmentId: string): Promise<void> {
	await db.transaction(async (transaction) => {
		const [row] = await transaction
			.delete(chatAttachments)
			.where(pendingChatAttachment(attachmentId))
			.returning({ objectKey: chatAttachments.objectKey })
		// Schedule deletion only for the object removed by this transaction.
		if (row?.objectKey) {
			await recordPendingObjectDeletions({ handle: transaction, objectKeys: [row.objectKey] })
		}
	})
}

// how long one attempt may take to read and extract a file, waiting for a child process included. it is under the
// five minutes the workflow gives each attempt, so a child process never outlives its attempt
const EXTRACTION_TIME_LIMIT_MS = 270_000

/**
 * Extracts the stored file's text, and returns the text as written or as chunks to summarize. A file's text is
 * extracted in a child process under a memory limit, in turn with the other Topics' files, so a file whose read takes
 * too much memory fails its own attempt and nothing else.
 */
export async function extractAttachmentText(attachmentId: string): Promise<ExtractedAttachment> {
	// load the row for its object key and content type, then read the stored bytes
	const deadline = performance.now() + EXTRACTION_TIME_LIMIT_MS
	const [attachment] = await db.select().from(attachments).where(eq(attachments.id, attachmentId))
	if (!attachment) {
		throw ApplicationFailure.nonRetryable(`attachment ${attachmentId} not found`, "AttachmentNotFound")
	}
	// authenticate before dispatching any bytes to a parser
	const { topicId, filename, contentType } = attachment
	const attachmentFile = await openProtectedFile(attachment)
	if (!attachmentFile) {
		throw new Error("Missing Topic attachment file")
	}
	const { bytes } = attachmentFile

	try {
		// an image has no text to extract, so the model describes it
		if (isImageAttachmentType(contentType)) {
			const litellmApiKey = await loadOrProvisionTopicOwnerLiteLLMKey(topicId)
			return toExtractedAttachment(await generateImageContext(toDataUrl(contentType, bytes), litellmApiKey))
		}

		// a table file's rows are written as table text and a short document is stored as written, with no model call,
		// and a longer document is chunked to summarize
		return await extractTopicAttachment({ contentType, filename, bytes, turnKey: topicId, deadline })
	} catch (error) {
		// a file that is the problem itself, like one with no readable text or a zip that declares too large an
		// unpacked size, fails at once and is never tried again
		if (error instanceof AttachmentValidationError) {
			throw ApplicationFailure.nonRetryable(error.message, "AttachmentRejected")
		}

		// a read that ran past its time or its memory limit would run past it again, so it is not tried again. a file
		// that only waited for a child process until its deadline is
		if (error instanceof AttachmentExtractionLimitError && error.limit !== "wait") {
			throw ApplicationFailure.nonRetryable(error.message, "AttachmentTooLarge")
		}
		// a waiting extraction can retry without exposing parser output
		if (error instanceof AttachmentExtractionLimitError) {
			throw error
		}
		throw new Error("Attachment extraction failed")
	}
}

// summarize one chunk into a context note with the cheap model, billed to the topic owner's key
export async function summarizeChunk(attachmentId: string, chunkText: string): Promise<string> {
	// read the attachment's topic, and fail an attachment that is gone
	const [attachment] = await db
		.select({ topicId: attachments.topicId })
		.from(attachments)
		.where(eq(attachments.id, attachmentId))
	if (!attachment) {
		throw ApplicationFailure.nonRetryable(`attachment ${attachmentId} not found`, "AttachmentNotFound")
	}

	// write the summary with the topic owner's key
	return generateAttachmentContext(chunkText, await loadOrProvisionTopicOwnerLiteLLMKey(attachment.topicId))
}

// merge the chunk summaries into one limited context, mark the attachment ready, and record its counts
export async function finalizeAttachment(
	attachmentId: string,
	summaries: string[],
	charCount: number,
	chunkCount: number,
): Promise<void> {
	// join the per-chunk notes and limit the merged context, then flip the attachment to ready
	const context = summaries.join("\n\n").slice(0, MAX_ATTACHMENT_CONTEXT_CHARS)
	await markAttachmentReady(attachmentId, context, charCount, chunkCount)
}

/** Stores table text or a short document as written. The merged-context slice would cut table text mid-row. */
export async function finalizeVerbatimAttachment(
	attachmentId: string,
	verbatimContext: string,
	charCount: number,
): Promise<void> {
	await markAttachmentReady(attachmentId, verbatimContext, charCount, 0)
}

// flip the attachment to ready with its settled context and counts
async function markAttachmentReady(
	attachmentId: string,
	context: string,
	charCount: number,
	chunkCount: number,
): Promise<void> {
	await db
		.update(attachments)
		.set({ status: "ready", context, error: null, charCount, chunkCount })
		.where(eq(attachments.id, attachmentId))
}

// mark an attachment failed with the reason and delete its stored object. the workflow fails its attachment whatever
// its status, and the reaper fails one only while it is still pending, so a row that finished meanwhile keeps its file
export async function failAttachment(attachmentId: string, message: string, isPendingOnly = false): Promise<void> {
	// record the failure and the object's key as pending in one transaction
	const objectKey = await db.transaction(async (transaction) => {
		// the failure on the attachment's row, which returns its key
		const isFailable = isPendingOnly
			? and(eq(attachments.id, attachmentId), eq(attachments.status, "pending"))
			: eq(attachments.id, attachmentId)
		const [attachment] = await transaction
			.update(attachments)
			.set({ status: "failed", error: message })
			.where(isFailable)
			.returning({ objectKey: attachments.objectKey })

		// the key as pending, if a row was failed
		if (attachment) {
			await recordPendingObjectDeletions({ handle: transaction, objectKeys: [attachment.objectKey] })
		}
		return attachment?.objectKey ?? null
	})

	// delete the object once the row is marked
	if (objectKey) {
		await deleteStoredObject(objectKey)
	}
}
