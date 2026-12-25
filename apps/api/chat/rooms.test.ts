// chat room list tests, read against a stubbed connection pool: the first page and an older one, the chat rooms the
// first page always lists, and each team's members once. the list route still accepts the flag that app version 0.1.0
// sends
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { ChatMention } from "@carlnotes/contracts/chat"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { parseJsonCursor, timedRowCursor } from "../cursors"
import { toSignedInApp } from "../testSession"
import * as mentions from "./mentions"
import { chatRoomRoute } from "./roomRoute"
import { CHAT_ROOM_MEMBER_PREVIEW_SIZE, CHAT_ROOMS_PAGE_SIZE, loadChatRooms } from "./rooms"

// put the connection pool and the mention spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// how many members the stubbed team has, how many topics its page read finds, and the unseen mentions by topic
type StubChatRoomsDatabaseOptions = {
	memberCount: number
	topicCount: number
	topicChatMentions?: Map<string, ChatMention[]>
}

// a database with one team the user is on, its topics newest first, and its first active members in username order.
// returns the parameters of each topic read
function stubChatRoomsDatabase({
	memberCount,
	topicCount,
	topicChatMentions = new Map(),
}: StubChatRoomsDatabaseOptions): unknown[][] {
	// the unseen mentions of the topics
	spyOn(mentions, "loadTeamChatMentions").mockResolvedValue(new Map())
	spyOn(mentions, "loadTeamTopicChatMentions").mockResolvedValue(topicChatMentions)
	spyOn(mentions, "loadTopicChatMentions").mockResolvedValue(topicChatMentions)
	const toTopicRow = (topicId: string, createdAt: string) => [
		`${topicId}:team-1`,
		createdAt,
		topicId,
		"team-1",
		`Topic ${topicId}`,
		createdAt,
	]

	// the team, its members, and its topics, by what each select reads
	const topicReadParameters: unknown[][] = []
	stubConnectionPool(({ text, values }) => {
		if (text.includes('inner join "teams"')) {
			return [["team-1", "Roasters", null, "2026-01-01T00:00:00.000Z"]]
		}
		if (text.includes('"ranked_members"')) {
			return Array.from({ length: Math.min(memberCount, CHAT_ROOM_MEMBER_PREVIEW_SIZE) }, (_, i) => [
				"team-1",
				`user-${i}`,
				`member${String(i).padStart(4, "0")}`,
				null,
				null,
				i + 1,
				memberCount,
			])
		}

		// the older topic that the first page asks for by id, or a page of topics
		topicReadParameters.push(values ?? [])
		if (!text.includes("limit")) {
			return [toTopicRow("topic-old", "2026-01-15T00:00:00.000000Z")]
		}
		return Array.from({ length: Math.min(topicCount, CHAT_ROOMS_PAGE_SIZE + 1) }, (_, i) =>
			toTopicRow(`topic-${i}`, `2026-02-01T00:00:${String(59 - i).padStart(2, "0")}.000000Z`),
		)
	})
	return topicReadParameters
}

test("the first page lists the newest topics, and an older one that holds a mention or that the user has open", async () => {
	// more topics than a page lists, with a mention in an older one
	const chatMention = { teamId: "team-1", chatMessageId: 1, authorUsername: "ana", isReply: false, excerpt: "hi" }
	const topicReadParameters = stubChatRoomsDatabase({
		memberCount: 200,
		topicCount: 500,
		topicChatMentions: new Map([["topic-old", [chatMention]]]),
	})
	const { rooms: chatRooms, nextCursor } = await loadChatRooms("user-1", { openTopicIds: ["topic-open"] })

	// the page's topics, then the older topic, then the team, which is the oldest
	expect(chatRooms).toHaveLength(CHAT_ROOMS_PAGE_SIZE + 2)
	expect(chatRooms.slice(-2).map((chatRoom) => chatRoom.topicId)).toEqual(["topic-old", null])
	expect(chatRooms.at(-2)?.chatMentions).toEqual([chatMention])
	expect(topicReadParameters.at(-1)).toEqual(expect.arrayContaining(["topic-open", "topic-old"]))

	// the next page starts after the last of the page's topics
	expect(parseJsonCursor(timedRowCursor, nextCursor ?? "")).toEqual({
		at: "2026-02-01T00:00:10.000000Z",
		id: "topic-49:team-1",
	})
})

test("a cursor's page lists only topic chat rooms after the cursor", async () => {
	const topicReadParameters = stubChatRoomsDatabase({ memberCount: 3, topicCount: 2 })
	const cursor = { at: "2026-02-01T00:00:10.000000Z", id: "topic-49:team-1" }
	const { rooms: chatRooms, nextCursor } = await loadChatRooms("user-1", { cursor })

	// the team's own chat room and its members came with the first page
	expect(chatRooms.map((chatRoom) => chatRoom.topicId)).toEqual(["topic-0", "topic-1"])
	expect(nextCursor).toBeNull()
	expect(topicReadParameters).toHaveLength(1)
	expect(topicReadParameters[0]).toEqual(expect.arrayContaining([cursor.at, cursor.id]))
})

test("the list names each team's first members once, on the team's own chat room, and counts the rest", async () => {
	// one team with 200 members and 28 topics
	stubChatRoomsDatabase({ memberCount: 200, topicCount: 28 })
	const { rooms: chatRooms } = await loadChatRooms("user-1")
	const chatRoomsWithMembers = chatRooms.filter((chatRoom) => chatRoom.chatRoomMembers.length > 0)
	expect(chatRoomsWithMembers.map((chatRoom) => chatRoom.topicId)).toEqual([null])

	// the first members in username order, and how many more the team has
	expect(chatRoomsWithMembers[0]?.additionalMemberCount).toBe(200 - CHAT_ROOM_MEMBER_PREVIEW_SIZE)
	expect(chatRoomsWithMembers[0]?.chatRoomMembers.map((chatRoomMember) => chatRoomMember.username)).toEqual(
		Array.from({ length: CHAT_ROOM_MEMBER_PREVIEW_SIZE }, (_, i) => `member${String(i).padStart(4, "0")}`),
	)
})

test("the chat room list is empty for a user on no team", async () => {
	// no team membership
	stubConnectionPool()
	expect(await loadChatRooms("user-1")).toEqual({ rooms: [], nextCursor: null })
})

test("the chat room list accepts the sharedMembers flag that app version 0.1.0 sends, and returns the same list", async () => {
	// one team with three members and two topics, read with and without the flag
	stubChatRoomsDatabase({ memberCount: 3, topicCount: 2 })
	const app = toSignedInApp(chatRoomRoute, "user-1")
	const plainResponse = await app.request("/rooms")
	const flaggedResponse = await app.request("/rooms?sharedMembers=1")

	// both reads succeed with the same chat rooms
	expect(flaggedResponse.status).toBe(200)
	expect(await flaggedResponse.json()).toEqual(await plainResponse.json())
})
