// the badge store's one rule: a chat room opened this session clears the count everywhere at once

import { afterAll, expect, test } from "bun:test"
import type { ChatMention, ChatRoom } from "@carlnotes/contracts/chat"
import {
	addChatRooms,
	markChatRoomOpened,
	setChatRooms,
	toChatRooms,
	toFirstChatMention,
	toNextChatRoomsCursor,
} from "./chatRoomStore"

// clear the store for the next test file
afterAll(() => setChatRooms([]))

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

// the chat menu's rows read this, so a row gets clears the moment its chat room opens instead of on the next poll
test("opening a room clears its mentions and leaves the others alone", () => {
	setChatRooms([TEAM_ROOM, TOPIC_ROOM])
	expect(toChatRooms().map((room) => room.chatMentions.length)).toEqual([1, 1])
	// the team's own chat room takes a null topic, which is what tells it from the topic's chat room in that team
	markChatRoomOpened(null, "team-a")
	expect(toChatRooms().map((room) => room.chatMentions.length)).toEqual([0, 1])
})

// the profile row and the teams row divide every chat room between them, so no chat mention is counted twice
test("the topic rooms and the team rooms cover every room exactly once", () => {
	setChatRooms([TEAM_ROOM, TOPIC_ROOM])
	const chatRooms = toChatRooms()
	const topicMentions = chatRooms.flatMap((chatRoom) => (chatRoom.topicId === null ? [] : chatRoom.chatMentions))
	const teamMentions = chatRooms.flatMap((chatRoom) => (chatRoom.topicId === null ? chatRoom.chatMentions : []))
	expect(topicMentions.length + teamMentions.length).toBe(chatRooms.flatMap((chatRoom) => chatRoom.chatMentions).length)
})

// the list names each team's members once, on the team's own chat room of the first page
test("an older page adds its rooms once, with the members of their team", () => {
	const chatRoomMembers = [{ userId: "user-1", username: "ana", avatarSource: null, avatarVersion: null }]
	setChatRooms([{ ...TEAM_ROOM, chatRoomMembers, additionalMemberCount: 3 }, TOPIC_ROOM], { nextCursor: "older" })
	addChatRooms([TOPIC_ROOM, { ...TOPIC_ROOM, topicId: "topic-2" }], null)

	// the chat room on both pages stays once, and the older one lists the team's members
	expect(toChatRooms().map((chatRoom) => chatRoom.topicId)).toEqual([null, "topic-1", "topic-2"])
	expect(toChatRooms().at(-1)).toMatchObject({ chatRoomMembers, additionalMemberCount: 3 })
	expect(toNextChatRoomsCursor()).toBeNull()
})

// the badge loads the earliest mention, so reading forward passes every later one in order
test("toFirstChatMention picks the lowest chat message id whatever order they arrive in", () => {
	const earlierChatMention = { ...CHAT_MENTION, chatMessageId: 7 }
	const laterChatMention = { ...CHAT_MENTION, chatMessageId: 91 }
	expect(toFirstChatMention([laterChatMention, earlierChatMention])?.chatMessageId).toBe(7)
	expect(toFirstChatMention([earlierChatMention, laterChatMention])?.chatMessageId).toBe(7)

	// one mention is its own earliest, and a chat room with none has nothing to load
	expect(toFirstChatMention([laterChatMention])?.chatMessageId).toBe(91)
	expect(
		toFirstChatMention([
			{ ...laterChatMention, firstUnseenChatMessageId: 1, additionalMentionCount: 996 },
			earlierChatMention,
		])?.chatMessageId,
	).toBe(1)
	expect(toFirstChatMention([])).toBeUndefined()
})
