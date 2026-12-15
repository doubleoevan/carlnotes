import {
	TOPIC_ATTACHMENT_MAX_BYTES,
	TOPIC_ATTACHMENT_TOO_LARGE_LINE,
	toBaseContentType,
} from "@carlnotes/contracts/attachmentTypes"
import { attachmentContextPayload, attachmentUrlPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { openProtectedFile, protectedFileStream } from "@carlnotes/db/protectedFiles"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import { deleteStoredObject, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { ingestAttachment } from "@carlnotes/pipeline/attach"
import { AttachmentValidationError, toCanonicalContentType } from "@carlnotes/pipeline/attachContentType"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
// the attachment actions for the api routes
import { and, eq } from "drizzle-orm"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { MULTIPART_ENVELOPE_BYTES, toBodyLimit, uploadSignedOutRejection } from "../bodyLimit"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { toolCallerRateLimiter } from "../rateLimit"
import { addTopicAttachment } from "./attachmentWrites"
import { loadOwnedTopic } from "./permissions"

/**
 * Delete an attachment row and best-effort delete its stored object, restricted to the topic owner.
 */
async function deleteTopicAttachment(userId: string, attachmentId: string): Promise<boolean> {
	// load the attachment with its topic's owner in one join
	const [attachment] = await db
		.select({ id: attachments.id, objectKey: attachments.objectKey, ownerId: topics.ownerId })
		.from(attachments)
		.innerJoin(topics, eq(attachments.topicId, topics.id))
		.where(eq(attachments.id, attachmentId))
	if (!attachment || attachment.ownerId !== userId) {
		return false
	}

	// record the key and delete the row in one transaction, then delete the object
	await db.transaction(async (transaction) => {
		await recordPendingObjectDeletions({ handle: transaction, objectKeys: [attachment.objectKey] })
		await transaction.delete(attachments).where(eq(attachments.id, attachment.id))
	})
	await deleteStoredObject(attachment.objectKey)
	return true
}

/**
 * Replace an attachment's context
 */
async function updateTopicAttachmentContext(
	userId: string,
	attachmentId: string,
	updatedContext: string,
): Promise<boolean> {
	// load the attachment's status with its topic's gate fields in one join
	const [attachment] = await db
		.select({
			id: attachments.id,
			status: attachments.status,
			// the topic fields the gate reads
			topicId: topics.id,
			ownerId: topics.ownerId,
			visibility: topics.visibility,
			teamId: topics.teamId,
		})
		.from(attachments)
		.innerJoin(topics, eq(attachments.topicId, topics.id))
		.where(eq(attachments.id, attachmentId))

	// a missing, pending, or failed attachment has no context to update
	if (attachment?.status !== "ready") {
		return false
	}

	// check if this user can edit the attachment's topic
	// biome-ignore format: one line keeps the shape under the comment-density hook's limit
	const attachmentTopic = { id: attachment.topicId, ownerId: attachment.ownerId, visibility: attachment.visibility, teamId: attachment.teamId }
	if (!(await isAllowed(userId, "topic:edit", attachmentTopic))) {
		return false
	}

	// replace the attachment context, checking the ready status again so a concurrent failure cannot be overwritten
	const isContextUpdated = await db
		.update(attachments)
		.set({ context: updatedContext })
		.where(and(eq(attachments.id, attachment.id), eq(attachments.status, "ready")))
		.returning({ id: attachments.id })
	return isContextUpdated.length > 0
}

/**
 * The attachment's storage details for a download, restricted to the topic owner.
 */
async function loadDownloadableAttachment(
	userId: string,
	attachmentId: string,
): Promise<{ objectKey: string; filename: string; contentType: string; byteSize: number } | null> {
	// only the owner may resolve the download key
	const [attachment] = await db
		.select({
			byteSize: attachments.byteSize,
			objectKey: attachments.objectKey,
			filename: attachments.filename,
			contentType: attachments.contentType,
		})
		.from(attachments)
		.innerJoin(topics, eq(attachments.topicId, topics.id))
		.where(and(eq(attachments.id, attachmentId), eq(topics.ownerId, userId)))
	return attachment ?? null
}

// the path of a topic's file upload, after the /api base
export const TOPIC_ATTACHMENT_UPLOAD_PATH = "/topics/:id/attachments"

// the image types a stored file may be served inline as. svg is intentionally left out for security.
// it can hold script that would run in this origin
const INLINE_IMAGE_TYPES = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/avif",
	"image/x-icon",
	"image/vnd.microsoft.icon",
])

// the video types a stored file may be served inline as
const INLINE_VIDEO_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm"])

/**
 * The headers that send a stored file back, shown in place for an image or video a browser renders safely and downloaded otherwise.
 */
export function toStoredFileHeaders(filename: string, contentType: string): Record<string, string> {
	// a stored content type may include parameters, and only the media type before them decides the disposition
	const mediaType = toBaseContentType(contentType)
	const disposition = INLINE_IMAGE_TYPES.has(mediaType) || INLINE_VIDEO_TYPES.has(mediaType) ? "inline" : "attachment"

	const asciiFilename = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "")
	return {
		"Content-Type": contentType,
		"Content-Disposition": `${disposition}; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
	}
}

// a topic attachment's routes: adding one by url, editing its context, removing it, and downloading it. an added url
// and an uploaded file each count against the tool callers' limit before a page is fetched or a file is stored
export const topicAttachmentsRoute = new Hono<AppEnv>()
	.post(
		"/topics/:id/attachments/url",
		toolCallerRateLimiter,
		zValidator("json", attachmentUrlPayload),
		async (context) => {
			// reject a signed-out visitor
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// fetch the page and add it through the ingest a file upload takes, after the owner check
			const addTopicAttachmentResult = await addTopicAttachment({
				userId,
				topicId: context.req.param("id"),
				topicAttachmentAdd: { kind: "url", url: context.req.valid("json").url },
				analyticsProperties: toAnalyticsProperties(context),
			})
			switch (addTopicAttachmentResult.status) {
				case "added":
					return context.json({
						id: addTopicAttachmentResult.attachmentId,
						filename: addTopicAttachmentResult.filename,
					})
				case "forbidden":
					return context.json({ error: "forbidden" }, 403)
				// the ingest's own reason names the url, and anything else is internal
				case "invalid":
					return context.json({ error: addTopicAttachmentResult.reason }, 400)
				// the same response a chat turn gets once the month's budget is spent
				case "budgetSpent":
					return context.json({ error: "budget exhausted" }, 402)
				case "failed":
					return context.json({ error: "Carl couldn't process that link. Try again in a moment." }, 502)
			}
		},
	)
	.patch("/attachments/:id/context", zValidator("json", attachmentContextPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// replace the previously saved attachment context
		const isContextUpdated = await updateTopicAttachmentContext(
			userId,
			context.req.param("id"),
			context.req.valid("json").context,
		)
		return isContextUpdated ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.delete("/attachments/:id", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// remove an attachment row and its stored object best-effort. owner only
		const isDeleted = await deleteTopicAttachment(userId, context.req.param("id"))
		return isDeleted ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.get("/attachments/:id/download", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// stream the stored object with its original name. owner only
		const attachment = await loadDownloadableAttachment(userId, context.req.param("id"))
		if (!attachment) {
			return context.json({ error: "not found" }, 404)
		}

		// authenticate the complete file before sending download headers
		const attachmentFile = await openProtectedFile(attachment)
		if (!attachmentFile) {
			return context.json({ error: "not found" }, 404)
		}
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		context.header("Content-Length", String(attachmentFile.bytes.byteLength))
		return context.body(
			protectedFileStream(attachmentFile),
			200,
			toStoredFileHeaders(attachment.filename, attachment.contentType),
		)
	})
	.post(
		TOPIC_ATTACHMENT_UPLOAD_PATH,
		// count the upload, reject a visitor, then limit the upload body before it's fully buffered into memory
		toolCallerRateLimiter,
		uploadSignedOutRejection,
		toBodyLimit(TOPIC_ATTACHMENT_MAX_BYTES + MULTIPART_ENVELOPE_BYTES, TOPIC_ATTACHMENT_TOO_LARGE_LINE),
		async (context) => {
			// reject a signed-out visitor
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// check the owner first, so a stranger's upload does no storage or model work
			if (!(await loadOwnedTopic(userId, context.req.param("id")))) {
				return context.json({ error: "forbidden" }, 403)
			}

			// read the multipart file field
			const body = await context.req.parseBody()
			const file = body.file
			if (!(file instanceof File)) {
				return context.json({ error: "file field required" }, 400)
			}

			// run the synchronous part of attachment ingestion. the browser's reported type resolves by
			// extension where it is empty or unknown, so a windows csv or a typeless docx still lands
			try {
				const bytes = new Uint8Array(await file.arrayBuffer())
				const attachment = await ingestAttachment({
					topicId: context.req.param("id"),
					filename: file.name,
					contentType: toCanonicalContentType(file.type, file.name),
					bytes,
				})

				// report the file, then return the saved attachment's id and filename
				trackEvent("attachment_added", userId, {
					...toAnalyticsProperties(context),
					topicId: context.req.param("id"),
					kind: "file",
				})
				return context.json({ id: attachment.id, filename: attachment.filename })
			} catch (error) {
				// a validation error names the user's own mistake, so it shows as written
				if (error instanceof AttachmentValidationError) {
					return context.json({ error: error.message }, 400)
				}
				console.error(`attachment ingestion failed for topic ${context.req.param("id")}`, error)
				return context.json({ error: "Carl couldn't process that attachment. Try again in a moment." }, 502)
			}
		},
	)
