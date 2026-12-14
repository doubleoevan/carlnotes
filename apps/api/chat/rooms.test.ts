// chat room list tests: one team with many members and topics sends each member once, on the team's own chat room,
// read against a stubbed connection pool. the list route still accepts the flag that app version 0.1.0 sends
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toSignedInApp } from "../testSession"
import * as mentions from "./mentions"
import { chatRoomRoute } from "./roomRoute"
import { loadChatRooms } from "./rooms"

// put the connection pool and the mention spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// how many members and owned topics the stubbed team has
type StubChatRoomsDatabaseOptions = {
	memberCount: number
	topicCount: number
}

// a database with one team the user is on, its owned topics, and its active members in username order
function stubChatRoomsDatabase({ memberCount, topicCount }: StubChatRoomsDatabaseOptions): void {
	// no unseen mentions in any chat room
	spyOn(mentions, "loadTeamChatMentions").mockResolvedValue(new Map())
	spyOn(mentions, "loadTopicChatMentions").mockResolvedValue(new Map())

	// the team, its topics newest last, and its members, by the table each select reads from
	stubConnectionPool(({ text }) => {
		if (text.includes('inner join "teams"')) {
			return [["team-1", "Roasters", null, "2026-01-01T00:00:00.000Z"]]
		}
		if (text.includes('inner join "users"')) {
			return Array.from({ length: memberCount }, (_, i) => [
				"team-1",
				`user-${i}`,
				`member${String(i).padStart(4, "0")}`,
				null,
				null,
			])
		}
		if (text.includes('from "topics"')) {
			return Array.from({ length: topicCount }, (_, i) => [
				`topic-${i}`,
				"team-1",
				`Topic ${i}`,
				`2026-02-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
			])
		}

		// the team holds no topic shared from another team
		return []
	})
}

test("the chat room list sends each team member once, on the team's own chat room, however many topics it holds", async () => {
	// one team with 200 members and 28 topics
	stubChatRoomsDatabase({ memberCount: 200, topicCount: 28 })
	const chatRooms = await loadChatRooms("user-1")

	// the team's own chat room lists every member in username order, and no topic chat room repeats them
	const teamChatRoom = chatRooms.find((chatRoom) => chatRoom.topicId === null)
	expect(chatRooms).toHaveLength(29)
	expect(teamChatRoom?.chatRoomMembers.map((chatRoomMember) => chatRoomMember.username)).toEqual(
		Array.from({ length: 200 }, (_, i) => `member${String(i).padStart(4, "0")}`),
	)
	const chatRoomsWithMembers = chatRooms.filter((chatRoom) => chatRoom.chatRoomMembers.length > 0)
	expect(chatRoomsWithMembers.map((chatRoom) => chatRoom.topicId)).toEqual([null])

	// the serialized list names each member once
	const serializedChatRooms = JSON.stringify(chatRooms)
	expect(serializedChatRooms.match(/"username":"member0007"/g)).toHaveLength(1)
})

test("a topic added to the team adds no member entries to the chat room list", async () => {
	// the same team with one topic and with twenty
	stubChatRoomsDatabase({ memberCount: 50, topicCount: 1 })
	const oneTopicChatRooms = await loadChatRooms("user-1")
	restoreConnectionPool()
	mock.restore()
	stubChatRoomsDatabase({ memberCount: 50, topicCount: 20 })
	const twentyTopicChatRooms = await loadChatRooms("user-1")

	// both lists hold the same fifty member entries
	const toMemberEntryCount = (chatRooms: typeof oneTopicChatRooms): number =>
		chatRooms.reduce((memberEntryCount, chatRoom) => memberEntryCount + chatRoom.chatRoomMembers.length, 0)
	expect(toMemberEntryCount(oneTopicChatRooms)).toBe(50)
	expect(toMemberEntryCount(twentyTopicChatRooms)).toBe(50)
})

test("the chat room list is empty for a user on no team", async () => {
	// no team membership
	stubConnectionPool()
	expect(await loadChatRooms("user-1")).toEqual([])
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
