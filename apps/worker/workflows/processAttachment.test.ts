// inspect the history the Temporal server actually retained, including failure attributes
import { expect, test } from "bun:test"
import { toPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { ApplicationFailure } from "@temporalio/activity"
import { createWorkflowTestEnvironment, runWithTestWorkers } from "./workflowTestFixtures"

test("attachment extracts, summaries and failures stay encrypted throughout Temporal history", async () => {
	const workflowTestEnvironment = await createWorkflowTestEnvironment()
	const taskQueue = "attachment-storage"
	const attachmentTextMarker = crypto.randomUUID()
	const finalizedSummaries: string[] = []
	const attachmentFailureMessages: string[] = []
	// Record only chat row IDs for this worker.
	const completedChatRows: string[] = []
	const cleanedUp: string[] = []
	const failUpload = async (id: string) => {
		cleanedUp.push(id)
	}
	const attachmentActivities = {
		failRoomImage: failUpload,
		failChatAttachmentSummary: failUpload,
		describeStoredRoomImage: async (id: string) => {
			if (id.startsWith("fail")) {
				throw ApplicationFailure.nonRetryable(attachmentTextMarker)
			}
			completedChatRows.push(id)
		},
		writeChatAttachmentSummary: async (id: string) => {
			if (id.startsWith("fail")) {
				throw ApplicationFailure.nonRetryable(attachmentTextMarker)
			}
			completedChatRows.push(id)
		},
		extractAttachmentText: async () => ({
			chunks: [attachmentTextMarker],
			charCount: attachmentTextMarker.length,
			verbatimContext: null,
		}),
		summarizeChunk: async (attachmentId: string, attachmentChunk: string) => {
			if (attachmentId === "fail") {
				const privateModelError = toPrivateModelError(new Error(attachmentChunk))
				throw ApplicationFailure.nonRetryable(privateModelError.message, "ProviderFailure")
			}
			return attachmentChunk
		},
		finalizeAttachment: async (_attachmentId: string, chunkSummaries: string[]) => {
			finalizedSummaries.push(...chunkSummaries)
		},
		failAttachment: async (_attachmentId: string, attachmentFailureMessage: string) => {
			attachmentFailureMessages.push(attachmentFailureMessage)
		},
	}

	// require a real completion and a real failure before testing the encoded histories
	try {
		await runWithTestWorkers(
			workflowTestEnvironment,
			[
				{
					workflowsPath: new URL("./processAttachment.ts", import.meta.url).pathname,
					taskQueue,
					activities: attachmentActivities,
				},
			],
			async () => {
				// Execute one chat summary on the same bounded worker queue without passing the file.
				await workflowTestEnvironment.client.workflow.execute("summarizeChatAttachment", {
					args: ["chat-row", null],
					taskQueue,
					workflowId: crypto.randomUUID(),
				})
				expect(completedChatRows).toEqual(["chat-row"])

				// Check that room recovery also passes only the row id.
				await workflowTestEnvironment.client.workflow.execute("recoverRoomImage", {
					args: ["room-image"],
					taskQueue,
					workflowId: crypto.randomUUID(),
				})
				expect(completedChatRows).toEqual(["chat-row", "room-image"])

				// Exhausted retries should fail the execution once after cleanup.
				for (const workflow of ["recoverRoomImage", "summarizeChatAttachment"]) {
					const id = "fail-" + workflow
					const handle = await workflowTestEnvironment.client.workflow.start(workflow, {
						args: workflow === "recoverRoomImage" ? [id] : [id, null],
						taskQueue,
						workflowId: crypto.randomUUID(),
					})
					// Require a terminal failure rather than a workflow timeout.
					const didFail = await handle.result().then(
						() => false,
						() => true,
					)
					expect(didFail).toBe(true)
					expect((await handle.describe()).status.name).toBe("FAILED")
					expect(cleanedUp).toContain(id)
				}

				// Check both completion paths for Topic attachments.
				for (const attachmentId of ["ready", "fail"]) {
					const attachmentWorkflowRun = await workflowTestEnvironment.client.workflow.start("processAttachment", {
						args: [attachmentId],
						taskQueue,
						workflowId: crypto.randomUUID(),
					})
					const isWorkflowSuccessful = await attachmentWorkflowRun.result().then(
						() => true,
						() => false,
					)
					expect(isWorkflowSuccessful).toBe(attachmentId === "ready")

					// walk the raw protobuf before its JSON conversion turns payloads into base64
					const workflowHistory = await attachmentWorkflowRun.fetchHistory()
					const workflowEvents = workflowHistory.events ?? []
					expect(countEncryptedHistoryPayloads(workflowEvents, attachmentTextMarker)).toBeGreaterThanOrEqual(3)
					const serializedHistory = JSON.stringify(workflowEvents)
					expect(serializedHistory.includes(attachmentTextMarker)).toBe(false)
					expect(serializedHistory.includes(Buffer.from(attachmentTextMarker).toString("base64"))).toBe(false)

					// the first activity returns the actual extract to the workflow
					const completedExtraction = workflowEvents.find(
						(event) => event.activityTaskCompletedEventAttributes,
					)?.activityTaskCompletedEventAttributes
					const extractionPayloadBytes = completedExtraction?.result?.payloads?.[0]?.data
					expect(
						Buffer.from(extractionPayloadBytes ?? [])
							.toString("latin1")
							.startsWith("enc2:"),
					).toBe(true)
					// the failure codec also protects the stack and cause
					if (attachmentId === "fail") {
						const encodedActivityFailure = workflowEvents.find((event) => event.activityTaskFailedEventAttributes)
							?.activityTaskFailedEventAttributes?.failure
						expect(encodedActivityFailure?.message).toBe("Encoded failure")
						expect(encodedActivityFailure?.stackTrace ?? "").toBe("")
					}
				}
			},
		)
		expect(finalizedSummaries.length === 1 && finalizedSummaries[0] === attachmentTextMarker).toBe(true)
		expect(attachmentFailureMessages).toEqual(["Attachment processing failed"])
	} finally {
		await workflowTestEnvironment.teardown()
	}
}, 120000)

// count payloads with an encryption marker so an empty history cannot pass
function countEncryptedHistoryPayloads(historyField: unknown, attachmentTextMarker: string): number {
	if (historyField instanceof Uint8Array) {
		const payloadBytes = Buffer.from(historyField)
		expect(payloadBytes.includes(attachmentTextMarker)).toBe(false)
		return Number(payloadBytes.subarray(0, 5).toString() === "enc2:")
	}
	// protobuf objects hold both nested records and repeated fields
	if (historyField && typeof historyField === "object") {
		return Object.values(historyField).reduce<number>(
			(payloadCount, nestedField) => payloadCount + countEncryptedHistoryPayloads(nestedField, attachmentTextMarker),
			0,
		)
	}
	return 0
}
