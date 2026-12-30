import { afterEach, expect, test } from "bun:test"
import { useMentionedChatMessage } from "@carlnotes/core/hooks/useMentionedChatMessage"
import { UPDATE_STORY_TOPIC_CHAT_ROOM } from "@carlnotes/core/lib/updateCountStoryFixtures"
import { activateChatAccount, selectChat, setChatId } from "@carlnotes/core/stores/chatConversationStore"
import { markChatRoomOpened, setChatRooms } from "@carlnotes/core/stores/chatRoomStore"
import { act } from "react"
import { renderTestHook } from "@/lib/hookTestHarness"
import { toTestChatRoomMessage, toTestChatRoomState } from "./chatRoomTestFixtures"

const { teamId, topicId } = UPDATE_STORY_TOPIC_CHAT_ROOM
afterEach(() => activateChatAccount(null))

// Open the room and clear its badge before messages load.
function openMentionedRoom(): void {
	activateChatAccount("reader")
	setChatRooms([UPDATE_STORY_TOPIC_CHAT_ROOM])
	selectChat({ kind: "room", teamId, topicId })
	markChatRoomOpened(topicId, teamId)
}

test("the earliest unread mention survives acknowledgment and a failed earlier page", async () => {
	openMentionedRoom()
	const visitedMessageIds: number[] = []
	let pageReadCount = 0
	const chatRoom = toTestChatRoomState({
		chatMessages: [toTestChatRoomMessage({ id: 102 })],
		hasEarlierChatMessages: true,
		loadEarlierChatMessages: async () => ++pageReadCount,
	})
	const mentionTest = await renderTestHook(() =>
		useMentionedChatMessage({
			teamId,
			topicId,
			chatRoom,
			onChatMessageFound: (chatMessageId) => visitedMessageIds.push(chatMessageId),
		}),
	)
	try {
		expect(pageReadCount).toBe(1)
		chatRoom.hasMessagePageLoadFailed = true
		await mentionTest.render()
		expect(pageReadCount).toBe(1)
		expect(visitedMessageIds).toEqual([])
		chatRoom.hasMessagePageLoadFailed = false
		await mentionTest.render()
		expect(pageReadCount).toBe(2)
		chatRoom.chatMessages = [toTestChatRoomMessage({ id: 101 }), ...chatRoom.chatMessages]
		await mentionTest.render()
		await mentionTest.render()
		expect(visitedMessageIds).toEqual([101])
		expect(mentionTest.read()).toBeNull()
	} finally {
		await mentionTest.close()
	}
})

test("only an exhausted room reports a missing mention and switching rooms discards the target", async () => {
	openMentionedRoom()
	const chatRoom = toTestChatRoomState({ isLoaded: false })
	const mentionTest = await renderTestHook(() =>
		useMentionedChatMessage({
			teamId,
			topicId,
			chatRoom,
			onChatMessageFound: () => {
				throw new Error("Unexpected jump")
			},
		}),
	)
	try {
		expect(mentionTest.read()).toBeNull()
		chatRoom.isLoaded = true
		await mentionTest.render()
		expect(mentionTest.read()).toBe("That message is no longer in this chat room.")
		chatRoom.isLoaded = false
		await act(async () => setChatId({ kind: "room", teamId, topicId }, 102))
		await mentionTest.render()
		expect(mentionTest.read()).toBeNull()
		await act(async () => {
			selectChat({ kind: "private", newTopic: true })
		})
		chatRoom.isLoaded = true
		chatRoom.chatMessages = [toTestChatRoomMessage({ id: 101 })]
		await mentionTest.render()
	} finally {
		await mentionTest.close()
	}
})
