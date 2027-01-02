// the chat room's shared attachment files: reading an upload before anything stores, and the write beside its chat
// message

import { CHAT_ROOM_ATTACHMENT_LIMIT, clipAttachmentText } from "@carlnotes/contracts/chat"
import type { ChatAttachment } from "@carlnotes/contracts/payloads"
import { type DbTransaction, db } from "@carlnotes/db"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import { chatRoomAttachments, chatRoomClears, chatRoomMessages, TEAM_DELETE_SCOPE } from "@carlnotes/db/schema/chat"
import { teams } from "@carlnotes/db/schema/teams"
import {
	clearPendingObjectDeletion,
	PENDING_OBJECT_DELETION_BATCH_SIZE,
	recordPendingObjectDeletionBeforeUpload,
	recordPendingObjectDeletions,
	toChatRoomAttachmentKey,
	toStoredObjectKeys,
	uploadAttachment,
} from "@carlnotes/db/store"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { generateImageContext } from "@carlnotes/pipeline/attach"
import { toCanonicalContentType } from "@carlnotes/pipeline/attachContentType"
import { and, count, eq, gte, inArray, or, type SQL } from "drizzle-orm"
import { trackBackgroundWork } from "../backgroundWork"
import { roomWorkSignal } from "../drain"
import { toExtractionDeadline } from "./attachmentExtraction"
import {
	contentTypeFromDataUrl,
	decodeDataUrl,
	type ExtractableChatAttachment,
	type PastDeadlineRejection,
	readChatAttachmentText,
	VIDEO_ATTACHMENT_CONTEXT,
} from "./chatAttachmentParts"
import { toTopicFilter } from "./roomAccess"

/**
 * Drain the matching rows in short transactions. The existing pending-deletion sweep removes the objects.
 */
export async function deleteChatRoomAttachmentRows(attachmentFilter: SQL): Promise<void> {
	for (;;) {
		// Lock one batch and record the keys before committing the deletes.
		const deletedCount = await db.transaction(async (transaction) => {
			const batch = transaction
				.select({ id: chatRoomAttachments.id })
				.from(chatRoomAttachments)
				.where(attachmentFilter)
				.orderBy(chatRoomAttachments.id)
				.limit(PENDING_OBJECT_DELETION_BATCH_SIZE)
				.for("update")

			// Keep the selected ids in SQL and return only the storage keys.
			const deleted = await transaction
				.delete(chatRoomAttachments)
				.where(inArray(chatRoomAttachments.id, batch))
				.returning({ objectKey: chatRoomAttachments.objectKey })
			await recordPendingObjectDeletions({ handle: transaction, objectKeys: toStoredObjectKeys(deleted) })
			return deleted.length
		})

		// Confirm the filter is empty even if a concurrent deletion shortened this batch.
		if (!deletedCount) {
			return
		}
	}
}

/**
 * Remove one file or the bounded files on a single message in the caller's transaction.
 */
export async function deleteMessageAttachments(transaction: DbTransaction, attachmentFilter: SQL): Promise<string[]> {
	const chatRoomAttachmentRows = await transaction
		.delete(chatRoomAttachments)
		.where(attachmentFilter)
		.returning({ objectKey: chatRoomAttachments.objectKey })

	// a row still uploading has no key yet
	const objectKeys = toStoredObjectKeys(chatRoomAttachmentRows)
	await recordPendingObjectDeletions({ handle: transaction, objectKeys })
	return objectKeys
}

// what a shared attachment file becomes before its chat message posts
export type PreparedChatRoomAttachment = {
	attachment: ChatAttachment
	// the document's words for carl's chat turns, empty for an image until its description arrives
	contextText: string
	bytes: Uint8Array | null
	contentType: string | null
}

// one shared attachment file to prepare: the file, the post's deadline from toExtractionDeadline, and the user who
// shared it
type PrepareChatRoomAttachmentOptions = { attachment: ChatAttachment; deadline: number; userId: string }

/**
 * Reads every attachment file a chat message shares, returning null if any one of them is rejected, or
 * why if one was not read before the post's deadline, so a rejected attachment file leaves neither a stored file
 * nor a chat message standing beside one that never landed.
 */
export async function prepareChatRoomAttachments(
	userId: string,
	topicId: string | null,
	teamId: string,
	attachments: ChatAttachment[],
): Promise<PreparedChatRoomAttachment[] | "attachmentLimitReached" | PastDeadlineRejection | null> {
	if (attachments.length === 0) {
		return []
	}

	// the uploader's file count in this chat room is limited, so one member cannot fill the chat room alone
	// ponytail: the read and the write do not serialize, so an uploader racing themself can land over the limit
	const [attachmentCountRow] = await db
		.select({ count: count() })
		.from(chatRoomAttachments)
		.where(
			and(
				toTopicFilter(chatRoomAttachments.topicId, topicId),
				eq(chatRoomAttachments.teamId, teamId),
				eq(chatRoomAttachments.uploaderUserId, userId),
			),
		)
	if ((attachmentCountRow?.count ?? 0) + attachments.length > CHAT_ROOM_ATTACHMENT_LIMIT) {
		return "attachmentLimitReached"
	}

	// one rejection rejects the whole chat message, so the files are read in order, and the first rejection stops it.
	// every file shares one deadline, so the post always responds before the server's idle timeout
	const preparedAttachments: PreparedChatRoomAttachment[] = []
	const deadline = toExtractionDeadline()
	for (const attachment of attachments) {
		// a rejected file stops the post with why
		const preparedAttachment = await prepareChatRoomAttachment({ attachment, deadline, userId })
		if (preparedAttachment === null || typeof preparedAttachment === "string") {
			return preparedAttachment
		}
		preparedAttachments.push(preparedAttachment)
	}
	// every attachment file cleared, so the chat message posts with all of them
	return preparedAttachments
}

// read one shared attachment file, with the uploader's limit already checked for the whole chat message.
// null if the file is rejected, and why if it was not read before the post's deadline
async function prepareChatRoomAttachment({
	attachment,
	deadline,
	userId,
}: PrepareChatRoomAttachmentOptions): Promise<PreparedChatRoomAttachment | PastDeadlineRejection | null> {
	// shared text stores its own words, clipped like a kept attachment's
	if (attachment.kind === "text") {
		return { attachment, contextText: clipAttachmentText(attachment.text), bytes: null, contentType: null }
	}

	// decode the file's bytes from its data url
	const bytes = decodeDataUrl(attachment.dataUrl)

	// a video has no words and carl can't watch it, so its bytes store with a fixed context
	if (attachment.kind === "video") {
		return {
			attachment,
			contextText: VIDEO_ATTACHMENT_CONTEXT,
			bytes,
			contentType: contentTypeFromDataUrl(attachment.dataUrl),
		}
	}
	// a pdf, word file, or workbook has words to pull out, and the room picker offers all three
	if (attachment.kind === "pdf" || attachment.kind === "document") {
		return prepareExtractableChatRoomAttachment({ attachment, deadline, userId, bytes })
	}
	// an image stores as-is, and its description is written after the post
	return { attachment, contextText: "", bytes, contentType: contentTypeFromDataUrl(attachment.dataUrl) }
}

// read a shared PDF, Word file, or workbook, whose bytes the caller decoded. null if the file is rejected,
// and why if it was not read before the post's deadline
async function prepareExtractableChatRoomAttachment({
	attachment,
	deadline,
	userId,
	bytes,
}: PrepareChatRoomAttachmentOptions & {
	attachment: ExtractableChatAttachment
	bytes: Uint8Array
}): Promise<PreparedChatRoomAttachment | PastDeadlineRejection | null> {
	// a file that cannot be read rejects the post with why, so nothing half-read ever stores
	const chatAttachmentText = await readChatAttachmentText({ attachment, bytes, deadline, userId })
	if ("rejection" in chatAttachmentText) {
		return chatAttachmentText.rejection === "attachmentUnreadable" ? null : chatAttachmentText.rejection
	}

	// the clipped text is the one that stores
	const contentType = toCanonicalContentType(contentTypeFromDataUrl(attachment.dataUrl), attachment.name)
	return { attachment, contextText: clipAttachmentText(chatAttachmentText.text), bytes, contentType }
}

// Prevent an upload that was in flight at the cutoff from recreating a cleared attachment.
async function canStoreRoomAttachment(
	transaction: DbTransaction,
	teamId: string,
	topicId: string | null,
	messageId: number,
) {
	// Serialize with the start of a room clear or team deletion and lock the parent message.
	await transaction.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("key share")

	// Skip a late upload whose message disappeared during the object write.
	const [message] = await transaction
		.select({ id: chatRoomMessages.id })
		.from(chatRoomMessages)
		.where(eq(chatRoomMessages.id, messageId))
		.for("key share")
	if (!message) {
		return false
	}

	// A team delete applies to all rooms. A clear stops at the saved message boundary.
	const [clear] = await transaction
		.select({ scope: chatRoomClears.scope })
		.from(chatRoomClears)
		.where(
			and(
				eq(chatRoomClears.teamId, teamId),
				or(
					eq(chatRoomClears.scope, TEAM_DELETE_SCOPE),
					and(eq(chatRoomClears.scope, toRoomClearScope(topicId)), gte(chatRoomClears.throughMessageId, messageId)),
				),
			),
		)
		.limit(1)
	return !clear
}

// Keep a team's own conversation separate from a deletion of the entire team.
export function toRoomClearScope(topicId: string | null) {
	return topicId === null ? "room" : `topic:${topicId}`
}

// store the shared file beside its chat message
export async function storeChatRoomAttachment(
	userId: string,
	username: string,
	topicId: string | null,
	teamId: string,
	chatMessageId: number,
	preparedAttachment: PreparedChatRoomAttachment,
	customerChat?: CustomerChat,
): Promise<void> {
	// the key is recorded as pending with the upload grace period, then the bytes are stored, so a row never points at
	// an object that failed to store
	const attachmentId = crypto.randomUUID()
	let objectKey: string | null = null
	if (preparedAttachment.bytes) {
		// the team's own chat room stores under a team path
		objectKey = toChatRoomAttachmentKey(topicId ?? `team-${teamId}`, attachmentId, preparedAttachment.attachment.name)
		await recordPendingObjectDeletionBeforeUpload(objectKey)
		await uploadAttachment(
			objectKey,
			preparedAttachment.bytes,
			preparedAttachment.contentType ?? "application/octet-stream",
		)
	}

	// the row, with the key's pending deletion cleared in the same transaction
	const stored = await db.transaction(async (transaction) => {
		if (!(await canStoreRoomAttachment(transaction, teamId, topicId, chatMessageId))) {
			return false
		}

		// Leave a discarded upload pending so that the sweep removes its object.
		await transaction.insert(chatRoomAttachments).values({
			id: attachmentId,
			topicId,
			teamId,
			messageId: chatMessageId,
			uploaderUserId: userId,
			uploaderUsername: username,
			kind: preparedAttachment.attachment.kind,
			name: preparedAttachment.attachment.name,
			objectKey,
			contentType: preparedAttachment.contentType,
			byteSize: preparedAttachment.bytes?.byteLength,
			context: preparedAttachment.contextText ?? "",
			status: preparedAttachment.attachment.kind === "image" ? "pending" : "ready",
		})
		if (objectKey) {
			await clearPendingObjectDeletion(objectKey, transaction)
		}
		return true
	})

	// an image's description arrives after the post, on the room's chat route
	if (stored && preparedAttachment.attachment.kind === "image" && "dataUrl" in preparedAttachment.attachment) {
		const { dataUrl } = preparedAttachment.attachment
		trackBackgroundWork(
			describeChatRoomImage({ attachmentId, userId, dataUrl, customerChat }).catch(() => {
				console.error("Failed to update the room image status", attachmentId)
			}),
		)
	}
}

// the shared image's row, its uploader, and its data url
type DescribeChatRoomImageOptions = {
	customerChat?: CustomerChat
	attachmentId: string
	userId: string
	dataUrl: string
}

/**
 * Describes a shared image in the background, filling the row that carl's chat turns read as data inside the fence.
 * A description that fails to generate marks the row failed.
 */
export async function describeChatRoomImage({
	customerChat,
	attachmentId,
	userId,
	dataUrl,
}: DescribeChatRoomImageOptions): Promise<void> {
	try {
		const signal = roomWorkSignal()
		// write the description, which fills the row's context and marks it ready
		const chatRoomImageDescription = await generateImageContext(
			dataUrl,
			customerChat ?? (await loadOrProvisionUserLiteLLMKey(userId)),
			signal,
		)
		await db
			.update(chatRoomAttachments)
			.set({ context: clipAttachmentText(chatRoomImageDescription), status: "ready" })
			.where(and(eq(chatRoomAttachments.id, attachmentId), eq(chatRoomAttachments.status, "pending")))
	} catch {
		// a failed description is saved to the chat room attachment row, so carl's chat turns skip it instead of reading an empty one
		console.error(`room image description failed for attachment ${attachmentId}`)
		await db
			.update(chatRoomAttachments)
			.set({ status: "failed" })
			.where(and(eq(chatRoomAttachments.id, attachmentId), eq(chatRoomAttachments.status, "pending")))
	}
}
