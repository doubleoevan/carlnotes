import { trackEvent } from "@carlnotes/server/analytics"
import { trackBackgroundWork } from "../backgroundWork"
// storing and deleting the attachments a user sends with a chat turn, different from the topic attachments that an
// owner uploads, with their routes

import { CHAT_ATTACHMENT_KEEP_LIMIT, clipAttachmentText } from "@carlnotes/contracts/chat"
import { db } from "@carlnotes/db"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import { chatAttachments } from "@carlnotes/db/schema/chat"
import {
	attachmentStream,
	clearPendingObjectDeletion,
	deleteStoredObject,
	deleteStoredObjects,
	recordPendingObjectDeletionBeforeUpload,
	recordPendingObjectDeletions,
	toChatAttachmentKey,
	toStoredObjectKeys,
	uploadAttachment,
} from "@carlnotes/db/store"
import { generateAttachmentContext } from "@carlnotes/pipeline/attach"
import { toCanonicalContentType } from "@carlnotes/pipeline/attachContentType"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { toStoredFileHeaders } from "../topic/attachments"
import { contentTypeFromDataUrl, decodeDataUrl, type StorableChatAttachment } from "./chatAttachmentParts"
import { loadDownloadableChatAttachment, streamVideoAttachment, toKeptAttachmentContext } from "./chatAttachmentReads"
import { toChatRejection } from "./chatTurnAuthorization"

/**
 * Store the topic chat attachments that went with the chat turn that just finished.
 * A failure is logged instead of being surfaced.
 */
export async function storeTopicChatAttachments(
	userId: string,
	topicId: string,
	chatTurnId: string | null,
	turnAttachments: StorableChatAttachment[],
	chatRoute?: string | CustomerChat,
	checkChatAccess?: () => Promise<boolean>,
): Promise<void> {
	// skip turns without attachments
	if (turnAttachments.length === 0) {
		return
	}

	// calculate how many attachment slots are left under the limit, which only kept attachments take
	const keptAttachments = await db
		.select({ id: chatAttachments.id })
		.from(chatAttachments)
		.where(
			and(eq(chatAttachments.userId, userId), eq(chatAttachments.topicId, topicId), eq(chatAttachments.isKept, true)),
		)
	let remainingAttachmentSlots = CHAT_ATTACHMENT_KEEP_LIMIT - keptAttachments.length

	for (const chatAttachment of turnAttachments) {
		// stop the whole batch when the reader loses access between attachments
		if (checkChatAccess && !(await checkChatAccess())) {
			return
		}
		// a kept attachment past the limit does not get stored
		const isAttachmentKept = chatAttachment.keep && remainingAttachmentSlots > 0

		// one failed attachment never stops the rest
		try {
			// only a kept attachment that actually stored uses up a limit slot
			if (
				await storeTopicChatAttachment(
					userId,
					topicId,
					chatTurnId,
					chatAttachment,
					isAttachmentKept,
					chatRoute,
					checkChatAccess,
				)
			) {
				trackEvent("chat_attachment_added", userId, { entryPoint: "api", isKept: isAttachmentKept })
				if (isAttachmentKept) {
					remainingAttachmentSlots -= 1
				}
			}
		} catch {
			// keep private documents and provider messages out of error reports
			reportError(new Error("Chat attachment storage failed"), "chat", { topicId, attachmentKind: chatAttachment.kind })
		}
	}
}

// one attachment, stored and summarized only when it is kept
async function storeTopicChatAttachment(
	userId: string,
	topicId: string,
	chatTurnId: string | null,
	chatAttachment: StorableChatAttachment,
	isAttachmentKept: boolean,
	chatRoute?: string | CustomerChat,
	checkChatAccess?: () => Promise<boolean>,
): Promise<boolean> {
	// an unkept PDF or paste is already in the question's own words, so only an image is worth its bytes
	if (!isAttachmentKept && chatAttachment.kind !== "image") {
		return false
	}
	// an unkept image is stored only under its own chat turn
	if (!isAttachmentKept && chatTurnId === null) {
		return false
	}

	// a text attachment has no file, so its own words are what gets stored, encrypted like a chat turn's text
	if (chatAttachment.kind === "text") {
		const clippedAttachmentText = clipAttachmentText(chatAttachment.text)

		// summarize the attachment and store the row
		const attachmentContext = await generateAttachmentContext(clippedAttachmentText, chatRoute)
		if (checkChatAccess && !(await checkChatAccess())) {
			return false
		}
		await db.insert(chatAttachments).values({
			userId,
			topicId,
			chatTurnId,
			isKept: isAttachmentKept,
			kind: "text",
			name: chatAttachment.name,
			rawText: clippedAttachmentText,
			context: attachmentContext,
			status: "ready",
		})
		return true
	}

	// a kept PDF's text was extracted once for the chat turn
	const attachmentBytes = decodeDataUrl(chatAttachment.dataUrl)
	const attachmentDocumentText =
		chatAttachment.kind === "pdf" || chatAttachment.kind === "document"
			? clipAttachmentText(chatAttachment.extractedText)
			: ""

	// image, PDF, and video attachments keep their original bytes under a key namespaced to the user.
	// the key is recorded as pending with the upload grace period first
	const attachmentId = crypto.randomUUID()
	const attachmentContentType = toCanonicalContentType(
		contentTypeFromDataUrl(chatAttachment.dataUrl),
		chatAttachment.name,
	)
	const attachmentObjectKey = toChatAttachmentKey(userId, topicId, attachmentId, chatAttachment.name)
	await recordPendingObjectDeletionBeforeUpload(attachmentObjectKey)
	if (checkChatAccess && !(await checkChatAccess())) {
		return false
	}
	await uploadAttachment(attachmentObjectKey, attachmentBytes, attachmentContentType)

	// summarize a kept attachment, then store the chat attachment row and clear the key's pending deletion in one
	// transaction. a failure deletes the object
	try {
		// discard a revoked upload before sending it for a summary
		await requireAttachmentAccess(checkChatAccess)
		const attachmentContext = isAttachmentKept
			? await toKeptAttachmentContext(chatAttachment, attachmentDocumentText, chatRoute)
			: ""

		await requireAttachmentAccess(checkChatAccess)
		// the row, with the key's pending deletion cleared
		await db.transaction(async (attachmentTransaction) => {
			await attachmentTransaction.insert(chatAttachments).values({
				id: attachmentId,
				userId,
				topicId,
				chatTurnId,
				isKept: isAttachmentKept,
				kind: chatAttachment.kind,
				name: chatAttachment.name,
				objectKey: attachmentObjectKey,
				contentType: attachmentContentType,
				byteSize: attachmentBytes.byteLength,
				context: attachmentContext,
				status: "ready",
			})
			await clearPendingObjectDeletion(attachmentObjectKey, attachmentTransaction)
		})
	} catch (attachmentWriteError) {
		// delete the object, then pass the failure on
		await discardUploadedObject(attachmentObjectKey)
		throw attachmentWriteError
	}
	return true
}

// route a lost grant through the same cleanup as any other failed upload
async function requireAttachmentAccess(checkChatAccess?: () => Promise<boolean>): Promise<void> {
	if (checkChatAccess && !(await checkChatAccess())) {
		throw new Error("Topic access changed")
	}
}

// record an uploaded object's key as pending again, then delete the object
async function discardUploadedObject(attachmentObjectKey: string): Promise<void> {
	await recordPendingObjectDeletions({ handle: db, objectKeys: [attachmentObjectKey] }).catch(() => {})
	await deleteStoredObject(attachmentObjectKey)
}

/**
 * Delete one kept attachment, scoped to its keeper, freeing its limit slot and best-effort deleting its stored object.
 * False if the attachment is not this user's kept one.
 */
async function deleteKeptAttachment(userId: string, keptAttachmentId: string): Promise<boolean> {
	// load the row first for its object key and the ownership check
	const [keptAttachment] = await db
		.select({ id: chatAttachments.id, objectKey: chatAttachments.objectKey })
		.from(chatAttachments)
		.where(
			and(
				eq(chatAttachments.id, keptAttachmentId),
				eq(chatAttachments.userId, userId),
				eq(chatAttachments.isKept, true),
			),
		)
	if (!keptAttachment) {
		return false
	}

	// record the key and delete the chat attachment row in one transaction, then delete the stored object
	const objectKeys = toStoredObjectKeys([keptAttachment])
	await db.transaction(async (transaction) => {
		await recordPendingObjectDeletions({ handle: transaction, objectKeys })
		await transaction.delete(chatAttachments).where(eq(chatAttachments.id, keptAttachment.id))
	})
	await deleteStoredObjects(objectKeys)
	return true
}

/**
 * Deletes the chat attachments for a topic, or for one user on that topic, with their stored objects.
 */
export async function deleteChatAttachments(topicId: string, userId?: string): Promise<void> {
	// read the rows with their keys
	const chatAttachmentRows = await db
		.select({ id: chatAttachments.id, objectKey: chatAttachments.objectKey })
		.from(chatAttachments)
		.where(
			userId
				? and(eq(chatAttachments.topicId, topicId), eq(chatAttachments.userId, userId))
				: eq(chatAttachments.topicId, topicId),
		)
	if (chatAttachmentRows.length === 0) {
		return
	}

	// record the keys and delete the rows in one transaction, then delete the objects without waiting for the deletes.
	// a failed delete stays recorded as pending
	const objectKeys = toStoredObjectKeys(chatAttachmentRows)
	await db.transaction(async (transaction) => {
		await recordPendingObjectDeletions({ handle: transaction, objectKeys })
		await transaction.delete(chatAttachments).where(
			inArray(
				chatAttachments.id,
				chatAttachmentRows.map((chatAttachmentRow) => chatAttachmentRow.id),
			),
		)
	})
	trackBackgroundWork(deleteStoredObjects(objectKeys))
}

// a chat attachment's routes, both scoped to the user who sent it
export const chatAttachmentsRoute = new Hono<AppEnv>()
	.delete("/chat-attachments/:id", async (context) => {
		// deleting a kept attachment is signed-in only and scoped to its keeper, freeing its limit slot. another
		// user's kept attachment reads as a missing one
		const userId = currentUser(context)
		if (!userId) {
			return toChatRejection(context, "signup")
		}
		const isDeleted = await deleteKeptAttachment(userId, context.req.param("id"))
		return isDeleted ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.get("/chat-attachments/:id/download", async (context) => {
		// downloading a chat attachment is signed-in only and scoped to the user who sent it
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		const chatAttachment = await loadDownloadableChatAttachment(userId, context.req.param("id"))
		if (!chatAttachment) {
			return context.json({ error: "not found" }, 404)
		}

		// text has no stored file, so its words download back directly
		if (chatAttachment.kind === "text") {
			return context.body(
				chatAttachment.text,
				200,
				toStoredFileHeaders(chatAttachment.name, "text/plain; charset=utf-8"),
			)
		}

		// a video serves inline so the bubble's player can stream it. everything else stays a download
		if (chatAttachment.kind === "video") {
			return streamVideoAttachment(context, chatAttachment)
		}
		return context.body(
			attachmentStream(chatAttachment.objectKey),
			200,
			toStoredFileHeaders(chatAttachment.name, chatAttachment.contentType),
		)
	})
