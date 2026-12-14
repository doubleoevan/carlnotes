// chat room access tests: a signed-out user, the team's own chat room, a topic chat room the team owns, holds a share
// of, or does not hold, and an inactive team member, read against a stubbed connection pool
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import { loadChatRoom } from "./roomAccess"

// the topic's owning team, the team it was shared with, and a team that holds neither
const OWNING_TEAM_ID = "team-owning"
const SHARED_WITH_TEAM_ID = "team-sharing"
const OTHER_TEAM_ID = "team-other"
const TOPIC_ID = "topic-1"

// put the connection pool's own query back after each test
afterEach(() => {
	restoreConnectionPool()
})

/**
 * Stubs the connection pool as a database with one topic, its owning and shared-with teams, and the given active team
 * members. The topic read finds the topic only if it filters by the team's ownership or share, as Postgres would.
 */
function stubChatRoomDatabase(activeMemberTeamIds: string[]): SentQuery[] {
	const holdingTeamIds = [OWNING_TEAM_ID, SHARED_WITH_TEAM_ID]
	return stubConnectionPool(({ text, values }) => {
		// the team's own chat room reads the team
		if (text.includes('from "teams"')) {
			return [[values[0]]]
		}

		// the topic read without the team filter would find the topic for any team
		if (text.includes('from "topics"')) {
			const isTeamFiltered = text.includes('"team_topics"') && text.includes("exists")
			const isTopicHeld = holdingTeamIds.some((teamId) => values.includes(teamId))
			return !isTeamFiltered || isTopicHeld ? [toTableRow(topics, { id: TOPIC_ID, teamId: OWNING_TEAM_ID })] : []
		}

		// the membership read finds an active team member only
		if (text.includes('from "team_members"')) {
			return activeMemberTeamIds.some((teamId) => values.includes(teamId)) ? [["member"]] : []
		}
		return []
	})
}

// a signed-out user has no chat room, and nothing is read
test("a signed-out user gets no chat room", async () => {
	const sentQueries = stubChatRoomDatabase([OWNING_TEAM_ID])
	expect(await loadChatRoom(null, TOPIC_ID, OWNING_TEAM_ID)).toBeNull()
	expect(sentQueries).toEqual([])
})

// the team's own chat room opens for an active team member with no topic
test("an active team member gets the team's own chat room", async () => {
	stubChatRoomDatabase([OWNING_TEAM_ID])
	expect(await loadChatRoom("user-1", null, OWNING_TEAM_ID)).toEqual({ topic: null, teamId: OWNING_TEAM_ID })
})

// the owning team's and the shared-with team's active members both get the topic
test("an active member of a team that owns or holds a share of the topic gets the topic", async () => {
	stubChatRoomDatabase([OWNING_TEAM_ID, SHARED_WITH_TEAM_ID])
	const owningChatRoom = await loadChatRoom("user-1", TOPIC_ID, OWNING_TEAM_ID)
	expect(owningChatRoom?.topic?.id).toBe(TOPIC_ID)
	expect(owningChatRoom?.teamId).toBe(OWNING_TEAM_ID)

	// the shared-with team's chat room names the shared-with team
	const sharedWithChatRoom = await loadChatRoom("user-1", TOPIC_ID, SHARED_WITH_TEAM_ID)
	expect(sharedWithChatRoom?.topic?.id).toBe(TOPIC_ID)
	expect(sharedWithChatRoom?.teamId).toBe(SHARED_WITH_TEAM_ID)
})

// a team that neither owns nor holds a share of the topic has no chat room there, even for its active member
test("a team that does not hold the topic gets no chat room", async () => {
	stubChatRoomDatabase([OTHER_TEAM_ID])
	expect(await loadChatRoom("user-1", TOPIC_ID, OTHER_TEAM_ID)).toBeNull()
})

// an inactive team member, or a non-member, gets no chat room even on the owning team
test("a user who is not an active team member gets no chat room", async () => {
	stubChatRoomDatabase([])
	expect(await loadChatRoom("user-1", TOPIC_ID, OWNING_TEAM_ID)).toBeNull()
	expect(await loadChatRoom("user-1", null, OWNING_TEAM_ID)).toBeNull()
})
