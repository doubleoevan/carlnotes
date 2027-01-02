// profile tests: a closing account's profile, its page read, and its Dashboards read as missing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { z } from "zod"
import { parseJsonCursor } from "./cursors"
import { dashboardsRoute } from "./dashboard/dashboardsRoute"
import { profilePageReadRoute } from "./profilePageRead"
import { profilesRoute } from "./profiles"
import { loadPublicTeams } from "./team/profileTeams"
import { toSignedInApp } from "./testSession"

// the connection pool, the Redis client, and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test("Team Up returns pages only for clients that request them", async () => {
	// Reject visitors and bad cursors before reading any memberships.
	const path = "/profiles/user-2/team-statuses"
	expect((await profilesRoute.request(path)).status).toBe(401)
	const app = toSignedInApp(profilesRoute, "user-1")
	expect((await app.request(path + "?cursor=bad")).status).toBe(400)

	// Keep the microsecond boundary at the fiftieth row.
	const at = "2026-03-01T00:00:00.000123Z"
	const teams = Array.from({ length: 51 }, (_, i) => [`team-${i}`, at, "Team", null, "member"])
	const queries = stubConnectionPool(({ text, values }) => {
		if (!text.includes('inner join "teams"')) {
			return []
		}
		return values.includes(at) ? teams.slice(50) : teams
	})
	// Enrich exactly one page.
	const first = await (await app.request(path + "?cursor=")).json()
	expect(first.teams).toHaveLength(50)
	expect(queries.length).toBe(3)

	// Follow the cursor and keep the original unpaged body for early versions.
	const last = await (await app.request(path + "?cursor=" + first.nextCursor)).json()
	expect(last.teams).toHaveLength(1)
	expect(last.nextCursor).toBeNull()
	expect(await (await app.request(path)).json()).toEqual({ teams: [...first.teams, ...last.teams] })
})

test("public Teams use ID to break name ties and count only one page", async () => {
	// Simulate matching names without altering the database's case-insensitive unique index.
	const rows = Array.from({ length: 51 }, (_, i) => [`team-${i}`, "Club", null, true, null, "member"])
	const queries = stubConnectionPool(({ text, values }) => {
		if (!text.includes('inner join "teams"')) {
			return []
		}
		return values.includes("team-49") ? rows.slice(50) : rows
	})

	// Keep hidden fields out of the result and the lookahead out of the counts.
	const first = await loadPublicTeams("person")
	expect(first.teams.length).toBe(50)
	expect(first.teams.every((team) => team.scanSpendCents === 0 && team.chatSpendCents === 0)).toBe(true)
	expect(queries.slice(1).every((query) => !query.values.includes("team-50"))).toBe(true)
	const boundary = parseJsonCursor(z.object({ id: z.string(), name: z.string() }), first.nextCursor ?? "")
	expect(boundary).toEqual({ name: "Club", id: "team-49" })
	expect((await loadPublicTeams("person", boundary)).teams.map((team) => team.teamId)).toEqual(["team-50"])
})

// user-1's row as the profile's user read selects it
const USER_ROW = ["user-1", "vienna", "2026-01-01T00:00:00.000Z", null, null, null, 0]

// a closing account is still in the users table, so only a read that leaves out closing accounts misses it
test("a closing account's profile, page read, and Dashboards are not found", async () => {
	// a Redis with no copies, a quiet console, and a users read that finds user-1 unless it leaves out closing accounts
	stubRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	stubConnectionPool(({ text }) =>
		text.includes('from "users"') && !text.includes('"closing_at" is null') ? [USER_ROW] : [],
	)

	// each read of the account is not found
	for (const [route, path] of [
		[profilesRoute, "/profiles/user-1"],
		[profilePageReadRoute, "/profiles/user-1/page"],
		[dashboardsRoute, "/dashboards/topicDashboard/user-1"],
		[dashboardsRoute, "/dashboards/podcastDashboard/user-1/page"],
	] as const) {
		expect({ path, status: (await route.request(path)).status }).toEqual({ path, status: 404 })
	}
})
