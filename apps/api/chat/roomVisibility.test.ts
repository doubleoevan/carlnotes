// tests for a member's view of a room's messages: their reported messages and their blocked people's are left out,
// and a delta is filtered by the blocked set alone
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { ChatRoomMessage } from "@carlnotes/contracts/chat"
import * as reports from "../report/reports"
import * as userBlocks from "../userBlocks"
import { createRoomAuthorBlocks, toNotUserBlockedChatRoomMessages, toVisibleChatRoomMessages } from "./roomVisibility"

afterEach(() => mock.restore())

// three messages: one by a blocked person, one the member reported, and Carl's
function toChatMessages(): ChatRoomMessage[] {
	return [toChatMessage(1, "user-blocked"), toChatMessage(2, "user-friend"), toChatMessage(3, null)]
}
function toChatMessage(id: number, authorUserId: string | null): ChatRoomMessage {
	return {
		id,
		content: "words",
		authorUserId,
		authorUsername: authorUserId ?? "Carl",
		authorAvatarSource: null,
		authorAvatarVersion: null,
		replyToChatMessageId: null,
		createdAt: "2026-10-29T12:00:00Z",
		isSpoken: false,
		attachments: [],
		linkPreviews: [],
	}
}

test("a loaded batch loses the member's reported messages and their blocked people's", async () => {
	spyOn(reports, "loadReportedSubjectIds").mockResolvedValue(new Set(["2"]))
	spyOn(userBlocks, "loadUserBlockedIds").mockResolvedValue(new Set(["user-blocked"]))
	const visibleChatMessages = await toVisibleChatRoomMessages("user-reader", toChatMessages())
	expect(visibleChatMessages.map((chatMessage) => chatMessage.id)).toEqual([3])
})

test("a stream checks new authors, then refreshes only a bounded set of recent authors", async () => {
	const read = spyOn(userBlocks, "loadUserBlockedIds").mockResolvedValue(new Set())
	const stream = createRoomAuthorBlocks("reader")
	await stream.refresh()
	await stream.forMessages([toChatMessage(1, null)])
	expect(read).not.toHaveBeenCalled()
	// Deduplicate authors and apply a block added while the stream remains open.
	const messages = [toChatMessage(2, "friend"), toChatMessage(3, "friend")]
	await stream.forMessages(messages)
	await stream.forMessages(messages)
	expect(read.mock.calls).toEqual([["reader", ["friend"]]])
	read.mockResolvedValue(new Set(["friend"]))
	await stream.refresh()
	expect((await stream.forMessages(messages)).has("friend")).toBe(true)
	// Evict an older author, then check again if they return.
	read.mockResolvedValue(new Set())
	await stream.forMessages(Array.from({ length: 500 }, (_, id) => toChatMessage(id, String(id))))
	await stream.refresh()
	expect(read.mock.calls.at(-1)?.[1]).toHaveLength(500)
	expect((await stream.forMessages(messages)).has("friend")).toBe(false)
	expect(read.mock.calls.at(-1)?.[1]).toEqual(["friend"])
})

test("a member who hid nothing sees the batch as loaded, and a delta is filtered without a query", async () => {
	spyOn(reports, "loadReportedSubjectIds").mockResolvedValue(new Set())
	spyOn(userBlocks, "loadUserBlockedIds").mockResolvedValue(new Set())
	const chatMessages = toChatMessages()
	expect(await toVisibleChatRoomMessages("user-reader", chatMessages)).toBe(chatMessages)
	expect(
		toNotUserBlockedChatRoomMessages(chatMessages, new Set(["user-blocked"])).map((chatMessage) => chatMessage.id),
	).toEqual([2, 3])
	expect(toNotUserBlockedChatRoomMessages(chatMessages, new Set())).toBe(chatMessages)
})
