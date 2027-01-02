import { expect, test } from "bun:test"
import type { ChatMention, ChatRoom } from "@carlnotes/contracts/chat"
import {
	addChatRooms,
	markChatRoomOpened,
	resetChatRooms,
	setChatRooms,
	useAllChatMentions,
	useChatMentionCount,
} from "@carlnotes/core/stores/chatRoomStore"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

// one waiting chat mention, which is what a badge counts
const CHAT_MENTION: ChatMention = {
	teamId: "team-a",
	chatMessageId: 1,
	authorUsername: "ana",
	isReply: false,
	excerpt: "hi",
}
// a team's own chat room and one of its topics', each with a chat mention waiting
const TEAM_ROOM: ChatRoom = {
	teamId: "team-a",
	topicId: null,
	name: "Agent Infra Crew",
	teamName: "Agent Infra Crew",
	teamAvatarVersion: null,
	chatMentions: [CHAT_MENTION],
	chatRoomMembers: [],
}
const TOPIC_ROOM: ChatRoom = { ...TEAM_ROOM, topicId: "topic-1", name: "Speed reading", chatMentions: [CHAT_MENTION] }

test("Team mentions beyond the first page count only toward Teams and the account", () => {
	function ChatMentionCounts() {
		const chatMentions = useAllChatMentions()
		return [
			useChatMentionCount(chatMentions),
			useChatMentionCount(chatMentions, "team"),
			useChatMentionCount([], "topic"),
		].join("/")
	}
	// Load two of five mentions across overlapping pages.
	resetChatRooms()
	setChatRooms([TEAM_ROOM], { teamMentionCount: 5, nextCursor: "more" })
	expect(renderToStaticMarkup(createElement(ChatMentionCounts))).toBe("5/5/0")
	addChatRooms([TEAM_ROOM, { ...TEAM_ROOM, teamId: "team-b" }], "more")
	expect(renderToStaticMarkup(createElement(ChatMentionCounts))).toBe("5/5/0")
	resetChatRooms()
})

test("keep unread totals across pages, clearing only rooms opened this session", () => {
	// Render the account total as the badge hooks read it.
	function AccountChatMentionCount() {
		return String(useChatMentionCount(useAllChatMentions()))
	}
	const readCount = () => renderToStaticMarkup(createElement(AccountChatMentionCount))
	resetChatRooms()
	setChatRooms([TEAM_ROOM, TOPIC_ROOM], { topicMentionCount: 3, nextCursor: "next" })
	expect(readCount()).toBe("4")

	// Count rooms on overlapping pages once and clear the opened topic.
	addChatRooms([TOPIC_ROOM, { ...TOPIC_ROOM, topicId: "topic-2" }], "last")
	expect(readCount()).toBe("4")
	markChatRoomOpened(TOPIC_ROOM.topicId, TOPIC_ROOM.teamId)
	expect(readCount()).toBe("3")
	addChatRooms([{ ...TOPIC_ROOM, topicId: "topic-3" }], null)
	expect(readCount()).toBe("3")

	// Clear the full count when accounts change.
	resetChatRooms()
	expect(readCount()).toBe("0")
})
