// chat attachment tests. what the payload accepts, how a chat turn's attachments group, what gets kept, that a kept
// file stores the text its chat turn read, and what a delete of somebody else's kept attachment responds
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { CHAT_ATTACHMENT_TEXT_CHARS, clipAttachmentText } from "@carlnotes/contracts/chat"
import { withAttachmentNote } from "@carlnotes/contracts/chatQuestionNotes"
import { type ChatAttachment, chatTurnPayload } from "@carlnotes/contracts/payloads"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as temporal from "@carlnotes/pipeline/temporalClient"
import { toSignedInApp } from "../testSession"
import * as attachmentExtraction from "./attachmentExtraction"
import { chatAttachmentsRoute, deleteChatAttachments, storeTopicChatAttachments } from "./attachments"
import { toAttachmentsByChatTurnId } from "./chatAttachmentReads"

// an attachment kind is validated: an image includes a data url and text includes text, never crossed
test("chatTurnPayload holds each attachment kind to its own field", () => {
	const image = { kind: "image", name: "shot.png", dataUrl: "data:image/png;base64,AA" }
	const text = { kind: "text", name: "notes.md", text: "notes" }
	expect(chatTurnPayload.safeParse({ question: "q", attachments: [image, text] }).success).toBe(true)

	// an invalid attachment kind is rejected: an image with text, text with a data url, and a non-image data url
	expect(
		chatTurnPayload.safeParse({ question: "q", attachments: [{ ...image, dataUrl: undefined, text: "x" }] }).success,
	).toBe(false)
	expect(
		chatTurnPayload.safeParse({ question: "q", attachments: [{ ...text, dataUrl: "data:image/png;base64,AA" }] })
			.success,
	).toBe(false)
	expect(
		chatTurnPayload.safeParse({ question: "q", attachments: [{ ...image, dataUrl: "data:text/html;base64,AA" }] })
			.success,
	).toBe(false)
})

// the stored question names what came with it, and a bare question passes through untouched
test("withAttachmentNote names the attachments once", () => {
	expect(withAttachmentNote("what is this?", [{ name: "a.png" }, { name: "b.md" }])).toBe(
		"what is this?\n\n[attached: a.png, b.md]",
	)
	expect(withAttachmentNote("plain", [])).toBe("plain")
})

// the chat turn payload accepts a PDF only under its own media type
test("chatTurnPayload checks that a pdf has a pdf data url", () => {
	const pdf = { kind: "pdf", name: "a.pdf", dataUrl: "data:application/pdf;base64,AA" }
	expect(chatTurnPayload.safeParse({ question: "q", attachments: [pdf] }).success).toBe(true)
	expect(
		chatTurnPayload.safeParse({ question: "q", attachments: [{ ...pdf, dataUrl: "data:image/png;base64,AA" }] })
			.success,
	).toBe(false)
})

// a clipped attachment tells the model where the cut happened, and a short attachment passes through untouched
test("clipAttachmentText marks the cut inside the limit", () => {
	expect(clipAttachmentText("short")).toBe("short")

	// an over-limit document stays inside the payload bound and ends on the marker with both totals
	const clippedAttachment = clipAttachmentText("x".repeat(80_000))
	expect(clippedAttachment.length).toBeLessThanOrEqual(CHAT_ATTACHMENT_TEXT_CHARS)
	expect(clippedAttachment).toEndWith(
		"[The attachment is cut here. It runs 80,000 characters and only the first 50,000 are included.]",
	)

	// a PDF that stopped reading pages early names its pages in place of its characters
	const clippedPdf = clipAttachmentText("x".repeat(52_000), 312)
	expect(clippedPdf.length).toBeLessThanOrEqual(CHAT_ATTACHMENT_TEXT_CHARS)
	expect(clippedPdf).toEndWith(
		"[The attachment is cut here. It runs 312 pages and only the first 50,000 characters are included.]",
	)

	// a text held in part is cut the same, and its marker names the whole length it is given
	const heldText = "x".repeat(50_100)
	expect(clipAttachmentText(heldText, undefined, 80_000)).toBe(clippedAttachment)
	expect(clipAttachmentText("short", undefined, 5)).toBe("short")
})

// a kept attachment is stored, summarized by a paid call, and gets added into every later chat turn
test("an attachment is only kept when the payload asks for it", () => {
	const chatTurn = chatTurnPayload.safeParse({
		question: "q",
		attachments: [
			{ kind: "text", name: "notes.md", text: "notes" },
			{ kind: "text", name: "kept.md", text: "kept", keep: true },
		],
	})
	expect(chatTurn.success).toBe(true)
	expect(chatTurn.data?.attachments[0]?.keep).toBe(false)
	expect(chatTurn.data?.attachments[1]?.keep).toBe(true)
})

// each chat turn gets back what it was sent with
test("attachments group under the chat turn they were sent with", () => {
	const attachmentsByChatTurnId = toAttachmentsByChatTurnId([
		{ id: "a-1", chatTurnId: "chat-turn-1", kind: "image", name: "latte.png" },
		{ id: "a-2", chatTurnId: "chat-turn-2", kind: "pdf", name: "paper.pdf" },
		{ id: "a-3", chatTurnId: "chat-turn-1", kind: "image", name: "mug.png" },
	])

	// one chat turn holds both of its own, in the order they were stored, each with its name and kind
	expect(attachmentsByChatTurnId.get("chat-turn-1")).toEqual([
		{ id: "a-1", kind: "image", name: "latte.png" },
		{ id: "a-3", kind: "image", name: "mug.png" },
	])
	expect(attachmentsByChatTurnId.get("chat-turn-2")).toEqual([{ id: "a-2", kind: "pdf", name: "paper.pdf" }])
})

// an attachment stored with no chat turn has nothing to group under
test("an attachment with no chat turn is dropped", () => {
	const attachmentsByChatTurnId = toAttachmentsByChatTurnId([
		{ id: "a-1", chatTurnId: null, kind: "text", name: "notes.md" },
	])
	expect(attachmentsByChatTurnId.size).toBe(0)
})

// an image the user kept, as the payload sends it
const KEPT_IMAGE: ChatAttachment = { kind: "image", name: "shot.png", dataUrl: "data:image/png;base64,AA", keep: true }

// put back the connection pool and every spied function after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("revoking access before storing a pending row prevents the write and summary dispatch", async () => {
	const queries = stubConnectionPool()
	const start = spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
	const text = { kind: "text", name: "memo", text: "test", keep: true } as const
	// Revoke access between the batch and the individual row.
	let checks = 0
	await storeTopicChatAttachments("reader", "topic", "turn", [text, text], undefined, async () => ++checks === 1)
	expect(start).not.toHaveBeenCalled()
	expect(queries.some((q) => q.text.startsWith("insert"))).toBe(false)
})

test("a kept image commits before the worker starts and a lost acknowledgement uses the same ID", async () => {
	const sentQueries = stubConnectionPool()
	spyOn(store, "recordPendingObjectDeletionBeforeUpload").mockResolvedValue()
	spyOn(store, "uploadAttachment").mockResolvedValue()
	spyOn(store, "clearPendingObjectDeletion").mockResolvedValue()
	// Model the commit boundary that the connection stub leaves out.
	const runTransaction = db.transaction
	let hasCommitted = false
	db.transaction = async (write, options) => {
		const result = await runTransaction(write, options)
		hasCommitted = true
		return result
	}
	// Observe both starts outside the store's error handler.
	const committedAtStart: boolean[] = []
	const start = spyOn(temporal, "startWorkflowOnce").mockImplementation(async () => {
		committedAtStart.push(hasCommitted)
		if (committedAtStart.length === 1) {
			throw new Error("lost acknowledgement")
		}
	})
	// Keep the workflow ID stable through the retry.
	await storeTopicChatAttachments("user-1", "topic-1", "turn-1", [KEPT_IMAGE])
	expect(committedAtStart).toEqual([true, true])
	expect(start).toHaveBeenCalledTimes(2)
	expect(start.mock.calls[0]).toEqual(start.mock.calls[1])
	expect(start.mock.calls[1]?.[0].args).toEqual([expect.any(String), null])
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith('insert into "chat_attachments"'))).toBe(true)
})

// a kept PDF stores the text its chat turn extracted, and the store never extracts the file again
test("a kept pdf summarizes the text its chat turn read without extracting it again", async () => {
	// a stubbed database and storage, and a summary that records the text it was given
	stubConnectionPool()
	spyOn(store, "recordPendingObjectDeletionBeforeUpload").mockResolvedValue()
	spyOn(store, "uploadAttachment").mockResolvedValue()
	spyOn(store, "clearPendingObjectDeletion").mockResolvedValue()
	const start = spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
	const extractTextSpy = spyOn(attachmentExtraction, "extractTextInChildProcess")

	// the kept PDF with the text its chat turn read
	const keptPdf = {
		kind: "pdf",
		name: "notes.pdf",
		dataUrl: "data:application/pdf;base64,AA",
		keep: true,
		extractedText: "Carl's notes from the chat turn.",
	} as const
	// Keep the extracted words out of the workflow arguments.
	await storeTopicChatAttachments("user-1", "topic-1", "turn-1", [keptPdf])
	expect(start).toHaveBeenCalledTimes(1)
	expect(JSON.stringify(start.mock.calls)).not.toContain(keptPdf.extractedText)
	expect(extractTextSpy).not.toHaveBeenCalled()
})

test("clearing a conversation's attachments records and deletes their rows without waiting for their objects", async () => {
	// one file with a stored object and one shared text without, and object deletes held until after the response
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select")
			? [
					["attachment-1", "chat/attachment-1.png"],
					["attachment-2", null],
				]
			: [],
	)
	const deletion = Promise.withResolvers<void>()
	const deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockReturnValue(deletion.promise)
	await deleteChatAttachments("topic-1", "user-1")
	deletion.resolve()

	// the key is recorded before the rows go, and only the stored object is deleted
	const writeTexts = sentQueries.map(({ text }) => text).filter((text) => /^(insert|delete)/.test(text))
	expect(writeTexts[0]).toStartWith('insert into "pending_object_deletions"')
	expect(writeTexts[1]).toStartWith('delete from "chat_attachments"')
	expect(deleteStoredObjectsSpy).toHaveBeenCalledWith(["chat/attachment-1.png"])
})

test("a failed page starts object deletion only for earlier commits", async () => {
	// Leave one page committed and roll back the next page's pending keys.
	const first = Array.from({ length: store.PENDING_OBJECT_DELETION_BATCH_SIZE }, (_, i) => [`a-${i}`, `chat/${i}`])
	let readCount = 0
	const queries = stubConnectionPool(({ text }) => {
		if (text.startsWith("select")) {
			return readCount++ === 0 ? first : [["b", "chat/uncommitted"]]
		}
		// Fail the delete after recording the second batch.
		if (readCount === 2 && text.startsWith("delete")) {
			throw new Error("failed delete")
		}
		return []
	})

	// Check the cursor and the one tracked batch.
	const remove = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	await expect(deleteChatAttachments("topic-1", "user-1")).rejects.toThrow()
	expect(remove).toHaveBeenCalledTimes(1)
	expect(remove).toHaveBeenCalledWith(first.map((row) => row[1]))
	const second = queries.filter((query) => query.text.startsWith("select"))[1]
	expect(second?.values).toContain(first.at(-1)?.[0])
	expect(second?.values).toContain("user-1")
})

// a kept attachment another user owns, or none at all, reads as a missing one
test("deleting a kept attachment the user does not own responds 404", async () => {
	stubConnectionPool()
	const response = await toSignedInApp(chatAttachmentsRoute, "user-1").request("/chat-attachments/a-1", {
		method: "DELETE",
	})
	expect(response.status).toBe(404)
	expect(await response.json()).toEqual({ error: "not found" })
})
