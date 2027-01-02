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
	PENDING_OBJECT_DELETION_BATCH_SIZE,
	recordPendingObjectDeletionBeforeUpload,
	recordPendingObjectDeletions,
	toChatAttachmentKey,
	toStoredObjectKeys,
	uploadAttachment,
} from "@carlnotes/db/store"
import { toCanonicalContentType } from "@carlnotes/pipeline/attachContentType"
import {
	ATTACHMENT_TASK_QUEUE,
	startWorkflowOnce,
	toChatAttachmentWorkflowId,
} from "@carlnotes/pipeline/temporalClient"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, gt, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { toStoredFileHeaders } from "../topic/attachments"
import { contentTypeFromDataUrl, decodeDataUrl, type StorableChatAttachment } from "./chatAttachmentParts"
import { loadDownloadableChatAttachment, streamVideoAttachment } from "./chatAttachmentReads"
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
	customerChat?: CustomerChat,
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
		.limit(CHAT_ATTACHMENT_KEEP_LIMIT)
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
					customerChat,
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
	customerChat?: CustomerChat,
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

	// Send the worker only a row ID and the pinned customer selection, never an API key or private document.
	const attachmentId = crypto.randomUUID()
	if (chatAttachment.kind === "text") {
		const rawText = clipAttachmentText(chatAttachment.text)
		await requireAttachmentAccess(checkChatAccess)
		await db.insert(chatAttachments).values({
			id: attachmentId,
			userId,
			topicId,
			chatTurnId,
			isKept: true,
			kind: "text",
			name: chatAttachment.name,
			rawText,
			context: "",
			status: "pending",
		})
		await startChatAttachmentSummary(attachmentId, customerChat)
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

	// Commit the upload and its pending summary before a potentially long model call.
	const needsSummary = isAttachmentKept && chatAttachment.kind !== "video"
	const videoContext =
		chatAttachment.kind === "video"
			? `The reader attached a video named "${chatAttachment.name}". Carl can't watch videos yet.`
			: ""
	try {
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
				rawText: attachmentDocumentText || null,
				context: videoContext,
				status: needsSummary ? "pending" : "ready",
			})
			await clearPendingObjectDeletion(attachmentObjectKey, attachmentTransaction)
		})
	} catch (attachmentWriteError) {
		// delete the object, then pass the failure on
		await discardUploadedObject(attachmentObjectKey)
		throw attachmentWriteError
	}
	// Leave a committed object in place if the workflow start needs retrying.
	if (needsSummary) {
		await startChatAttachmentSummary(attachmentId, customerChat)
	}
	return true
}

// Use the same workflow ID on a lost start acknowledgement.
async function startChatAttachmentSummary(attachmentId: string, customerChat?: CustomerChat): Promise<void> {
	const start = (): Promise<void> =>
		startWorkflowOnce({
			workflow: "summarizeChatAttachment",
			taskQueue: ATTACHMENT_TASK_QUEUE,
			workflowId: toChatAttachmentWorkflowId(attachmentId),
			args: [attachmentId, customerChat ?? null],
			workflowIdReusePolicy: "REJECT_DUPLICATE",
		})
	await start().catch(start)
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
	// Keep one deletion queue for committed batches, including when a later batch fails.
	const pendingObjectKeys: string[] = []
	const attachmentFilter = and(
		eq(chatAttachments.topicId, topicId),
		userId === undefined ? undefined : eq(chatAttachments.userId, userId),
	)
	let lastAttachmentId: string | undefined
	try {
		for (;;) {
			// Read one ordered batch within the original conversation.
			const attachmentRows = await db
				.select({ id: chatAttachments.id, objectKey: chatAttachments.objectKey })
				.from(chatAttachments)
				.where(
					and(attachmentFilter, lastAttachmentId === undefined ? undefined : gt(chatAttachments.id, lastAttachmentId)),
				)
				.orderBy(chatAttachments.id)
				.limit(PENDING_OBJECT_DELETION_BATCH_SIZE)
			// Stop after an empty page, including an exact multiple of the batch size.
			const lastAttachment = attachmentRows.at(-1)
			if (!lastAttachment) {
				break
			}

			// Record the keys and delete their attachment rows atomically.
			const objectKeys = toStoredObjectKeys(attachmentRows)
			await db.transaction(async (transaction) => {
				await recordPendingObjectDeletions({ handle: transaction, objectKeys })
				// Retain the conversation filter alongside the bounded list of IDs.
				const attachmentIds = attachmentRows.map((row) => row.id)
				await transaction
					.delete(chatAttachments)
					.where(and(attachmentFilter, inArray(chatAttachments.id, attachmentIds)))
			})

			// Advance only after the transaction commits.
			pendingObjectKeys.push(...objectKeys)
			if (attachmentRows.length < PENDING_OBJECT_DELETION_BATCH_SIZE) {
				break
			}
			lastAttachmentId = lastAttachment.id
		}
	} finally {
		// Start one tracked cleanup even after a partial failure.
		if (pendingObjectKeys.length) {
			trackBackgroundWork(deleteStoredObjects(pendingObjectKeys))
		}
	}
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
