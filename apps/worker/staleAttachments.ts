import { db } from "@carlnotes/db"
import { chatAttachments, chatRoomAttachments } from "@carlnotes/db/schema/chat"
import { attachments } from "@carlnotes/db/schema/topics"
import {
	ATTACHMENT_STEP_TIMEOUT_MS,
	MAX_ATTACHMENT_PROCESSING_MS,
	REAPER_MARGIN_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import {
	ATTACHMENT_TASK_QUEUE,
	startAttachmentWorkflow,
	startWorkflowOnce,
	toAttachmentWorkflowId,
	toChatAttachmentWorkflowId,
} from "@carlnotes/pipeline/temporalClient"
import { reportError } from "@carlnotes/server/monitoring"
import { and, asc, lt, sql } from "drizzle-orm"
import { REAP_BATCH_SIZE, type ReapedKind, type RestartOutcome, type StaleRow } from "./reaper"
import { loadCreatedStaleRows, recordRestart } from "./staleWorkRows"
import { failAttachment, failChatAttachmentSummary, failRoomImage } from "./workflows/processAttachmentActivities"

// start an attachment's processing again on its own row and its stored file, then record the restart
async function restartAttachmentProcessing({ id }: StaleRow): Promise<RestartOutcome> {
	await startAttachmentWorkflow(id)
	return recordRestart(attachments, id, "pending")
}

// fail an attachment that is still pending, as its own workflow fails it, and report it
async function failStaleAttachment({ id }: StaleRow, reason: string): Promise<void> {
	await failAttachment(id, reason, true)
	reportError(new Error("an attachment never finished processing and was failed"), "worker", {
		attachmentId: id,
		reason,
	})
}

// the attachments stuck pending
export const STALE_ATTACHMENTS: ReapedKind<StaleRow> = {
	name: "attachment",
	stage: "worker",
	limitMs: MAX_ATTACHMENT_PROCESSING_MS + REAPER_MARGIN_MS,
	loadStaleRows: (startedBefore) =>
		loadCreatedStaleRows({
			table: attachments,
			status: "pending",
			toWorkflowId: toAttachmentWorkflowId,
			startedBefore,
		}),
	restartWork: restartAttachmentProcessing,
	failRow: failStaleAttachment,
}

// Reuse the attachment queue and a stable id for a single recovery attempt after an API crash.
function toRoomImageWorkflowId(attachmentId: string) {
	return `room-image-${attachmentId}`
}

export const STALE_ROOM_IMAGES: ReapedKind<StaleRow> = {
	name: "room image",
	stage: "worker",
	limitMs: ATTACHMENT_STEP_TIMEOUT_MS + REAPER_MARGIN_MS,
	loadStaleRows: (startedBefore) =>
		loadCreatedStaleRows({
			table: chatRoomAttachments,
			status: "pending",
			filter: sql`${chatRoomAttachments.kind} = 'image'`,
			toWorkflowId: toRoomImageWorkflowId,
			startedBefore,
		}),
	// A repeated start after a lost acknowledgement must not charge for a second recovery.
	restartWork: async ({ id }) => {
		await startWorkflowOnce({
			workflow: "recoverRoomImage",
			taskQueue: ATTACHMENT_TASK_QUEUE,
			workflowId: toRoomImageWorkflowId(id),
			workflowIdReusePolicy: "REJECT_DUPLICATE",
			args: [id],
		})
		return recordRestart(chatRoomAttachments, id, "pending")
	},
	failRow: ({ id }) => failRoomImage(id),
}

// A kept upload has no durable payer information. Discard it only once Temporal confirms the workflow is gone.
export const STALE_CHAT_ATTACHMENTS: ReapedKind<StaleRow> = {
	name: "chat attachment",
	stage: "worker",
	limitMs: MAX_ATTACHMENT_PROCESSING_MS + REAPER_MARGIN_MS,
	loadStaleRows: async (startedBefore) => {
		// Use the pending upload index and leave running work alone.
		const rows = await db
			.select({ id: chatAttachments.id, startedAt: chatAttachments.createdAt })
			.from(chatAttachments)
			.where(
				and(
					sql`${chatAttachments.status} = 'pending' and ${chatAttachments.isKept}`,
					lt(chatAttachments.createdAt, startedBefore),
				),
			)
			.orderBy(asc(chatAttachments.createdAt))
			.limit(REAP_BATCH_SIZE)
		return rows.map((row) => ({
			...row,
			workflowId: toChatAttachmentWorkflowId(row.id),
			restartState: "unavailable" as const,
		}))
	},
	restartWork: async () => "failed",
	failRow: ({ id }) => failChatAttachmentSummary(id),
}
