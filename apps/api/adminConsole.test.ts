// admin console tests for the contribution math that the totals summary reports, and the users table's and the teams
// table's reads

import { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSqliteRows } from "@carlnotes/db/connectionPoolStub"
import { startOfUtcMonth } from "@carlnotes/db/quotas"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import {
	computeContributionCents,
	loadAdminTeamMembers,
	loadAdminTeamRows,
	loadAdminUserRows,
	loadAdminUserTeams,
} from "./adminConsole"
import { loadToolTeams, toCountsByTeamId } from "./team/helpers"

// each test writes through an in-memory Redis
beforeEach(() => {
	stubRedisClient()
})

// put the connection pool and Redis back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

test("the next membership stays out of the admin page's count, spend and mention reads", async () => {
	// Give the user an extra membership at a tied timestamp.
	const queries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "id" from "users"')) {
			return [["user"]]
		}
		if (text.includes('from "team_members" inner join "teams"') && text.includes('"inviters"')) {
			return Array.from({ length: 51 }, (_, i) => [
				`team-${i}`,
				"Team",
				"member",
				true,
				null,
				null,
				"2026-07-01T12:00:00.000012Z",
				null,
				null,
				null,
				null,
			])
		}
		return []
	})
	// Check the first page before inspecting follow-up reads.
	const page = await loadAdminUserTeams("user")
	if (!page || page === "invalidCursor") {
		throw new Error("missing page")
	}
	expect(page.teams).toHaveLength(50)
	expect(page.nextCursor).toBeTruthy()

	// Every enrichment query must exclude the lookahead.
	expect(queries.some(({ values }) => values.includes("team-49"))).toBe(true)
	expect(queries.some(({ values }) => values.includes("team-50"))).toBe(false)
	expect(await loadAdminUserTeams("user", "bad")).toBe("invalidCursor")
})

test("the MCP team window only reads counts for the requested teams", async () => {
	// Return two teams with a third left for the next page.
	const queries = stubConnectionPool(({ text }) =>
		text.includes('from "team_members" inner join "teams"')
			? ["first", "second", "third"].map((id) => [id, id, null, true, "member"])
			: [],
	)
	const page = await loadToolTeams("user", 5, 2)
	expect(page.hasMore).toBe(true)
	expect(page.teams.map((team) => team.teamId)).toEqual(["first", "second"])
	expect(queries).toHaveLength(3)
	expect(queries[0]?.values.slice(-2)).toEqual([3, 5])
	expect(queries.slice(1).every((q) => !q.values.includes("third"))).toBe(true)
})

// contribution is net revenue minus tracked variable cost minus the optional fixed-cost constant
test("computeContributionCents nets revenue against tracked cost and the fixed constant", () => {
	// revenue over cost yields a positive contribution. the fixed constant lowers it further
	expect(computeContributionCents(10_000, 3_000, 0)).toBe(7_000)
	expect(computeContributionCents(10_000, 3_000, 2_000)).toBe(5_000)
	// a negative result is kept if tracked cost exceeds revenue
	expect(computeContributionCents(1_000, 3_000, 0)).toBe(-2_000)
})

// contribution is unavailable if net web revenue could not be read
test("computeContributionCents is null if revenue is unavailable", () => {
	expect(computeContributionCents(null, 3_000, 0)).toBeNull()
})

// a user row as the users table's read selects it: no avatar upload, no block, no override, and no LiteLLM key
function toAdminUserDatabaseRow(userId: string, plan: string): unknown[] {
	const [avatarSource, role, signedUpAt] = ["generated", "user", "2026-11-01 00:00:00+00"]
	return [userId, `${userId}@example.com`, userId, avatarSource, null, role, null, plan, null, signedUpAt, null, null]
}

// an owner's Inspections bill the owner whoever started each one, and the users table sums them into the owner's row, a
// deleted Topic's included
test("the users table sums each owner's Inspections into the owner's Inspections column", async () => {
	// two users without a LiteLLM key, the owner's month of Inspections, and nothing else
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "inspections"')) {
			return [["owner", 0, 0, 350, 350]]
		}
		// the users read, and an empty result for every other read
		if (text.startsWith('select "id", "email"')) {
			return [toAdminUserDatabaseRow("owner", "enterprise"), toAdminUserDatabaseRow("member", "free")]
		}
		return []
	})

	// read the two users' rows
	const userRows = await loadAdminUserRows(["owner", "member"])

	// the owner's column holds the sum, the member's holds none, and the sum does not read the topics table
	expect(userRows.map((userRow) => [userRow.id, userRow.inspectionSpendCents])).toEqual([
		["owner", 350],
		["member", 0],
	])
	const inspectionSumQueries = sentQueries.filter(({ text }) => text.includes('from "inspections"'))
	expect(inspectionSumQueries).toHaveLength(1)
	expect(inspectionSumQueries[0]?.text).not.toContain('"topics"')
})

// a team that owns topics A and B, with B also shared into it, and topic C shared in, with this month's scans and chat
// on each topic and one turn in the team's own room
function toTeamDatabase(): Database {
	// the teams, their members, and the topics they own or share
	const teamDatabase = new Database(":memory:")
	teamDatabase.exec(`
		create table teams (id text, name text, is_public integer, created_at text, avatar_key text);
		create table team_members (team_id text, user_id text, is_active integer);
		create table topics (id text, team_id text);
		create table team_topics (team_id text, topic_id text);
	`)

	// the scans with the podcast episodes and films they led to, and the chat turns the spend sums
	teamDatabase.exec(`
		create table scans (id text, topic_id text, started_at text, cost numeric);
		create table episodes (id text, scan_id text, cost numeric);
		create table topic_videos (episode_id text, cost numeric);
		create table chat_turns (topic_id text, team_id text, kind text, created_at text, cost numeric);
	`)

	// the rows, all spent an hour into the month
	const thisMonth = new Date(startOfUtcMonth(new Date()).getTime() + 3_600_000).toISOString()
	teamDatabase.exec(`
		insert into teams values ('team-1', 'Team', 0, '2026-11-01 00:00:00+00', null);
		insert into team_members values ('team-1', 'member-1', 1);
		insert into topics values ('topic-a', 'team-1'), ('topic-b', 'team-1'), ('topic-c', 'other-team');
		insert into team_topics values ('team-1', 'topic-b'), ('team-1', 'topic-c');
		insert into scans values ('scan-a', 'topic-a', '${thisMonth}', 1), ('scan-b', 'topic-b', '${thisMonth}', 0.5),
			('scan-c', 'topic-c', '${thisMonth}', 5);
		insert into chat_turns values ('topic-a', null, 'private', '${thisMonth}', 0.25),
			('topic-c', null, 'private', '${thisMonth}', 2), (null, 'team-1', 'chat_room', '${thisMonth}', 0.1);
	`)
	return teamDatabase
}

test("the admin member table reads one extra active member and continues after the last displayed name", async () => {
	const members = Array.from({ length: 101 }, (_, i) => ["user" + i, "name" + i, null, null, "member", true, true])
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "teams"')) {
			return [["team"]]
		}
		return text.includes('join "users"') ? members : [[101, 1, 98]]
	})
	// load the first hundred and retain the last displayed name
	const page = await loadAdminTeamMembers("team")
	if (!page || page === "invalidCursor" || !page.nextCursor) {
		throw new Error("Missing member cursor")
	}

	// check the query boundary and the whole table's counts
	expect(page.members).toHaveLength(100)
	expect(page.totals).toMatchObject({ rowCount: 101, leaderCount: 1, shownCount: 98 })
	expect(queries.some((query) => query.values.includes(101))).toBe(true)
	await loadAdminTeamMembers("team", { cursor: page.nextCursor })
	expect(queries.some((query) => query.values.includes("user99") && query.values.includes("name99"))).toBe(true)
	expect(await loadAdminTeamMembers("team", { cursor: "no" })).toBe("invalidCursor")
})

// a topic the team owns and also holds a shared row for counts once, and a topic shared in counts too, on both pages
test("the teams table and the teams page count each of a team's topics once", async () => {
	using teamDatabase = toTeamDatabase()
	stubConnectionPool((sentQuery) => toSqliteRows(teamDatabase, sentQuery))
	const [teamRow] = await loadAdminTeamRows(["team-1"])
	expect(teamRow).toMatchObject({ memberCount: 1, topicCount: 3 })
	expect(await toCountsByTeamId(["team-1"])).toEqual(new Map([["team-1", { memberCount: 1, topicCount: 3 }]]))
})

// a team's spend is its owned topics' scans and chat and its own room's chat, never a shared-in topic's
test("the teams table's spend leaves out the topics shared into the team", async () => {
	using teamDatabase = toTeamDatabase()
	stubConnectionPool((sentQuery) => toSqliteRows(teamDatabase, sentQuery))
	const [teamRow] = await loadAdminTeamRows(["team-1"])
	expect({ scanSpendCents: teamRow?.scanSpendCents, chatSpendCents: teamRow?.chatSpendCents }).toEqual({
		scanSpendCents: 150,
		chatSpendCents: 35,
	})
})
