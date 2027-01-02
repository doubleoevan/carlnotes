// team delete tests: a team deleted with nobody else on it leaves the edge with its avatar and its Team Dashboard, and
// a refused delete purges nothing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as store from "@carlnotes/db/store"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { stubEdgePurge, toPurgedTags } from "../edgePurgeTestFixtures"
import { deleteTeam } from "./deleteTeam"

// the edge purge's settings, put back after each test with the spies, Redis, and the connection pool's own query
const restoreEnvSettings = saveEnvSettings(["CLOUDFLARE_ZONE_ID", "CLOUDFLARE_API_TOKEN"])
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
	restoreEnvSettings()
})

// the rows the stub returns for a delete's queries, with the caller's role, the locked team row, the caller as the one
// active member, a team row with no avatar, and no rows for the rest
function toSoloTeamRows({ text }: SentQuery, teamRole: string): unknown[] {
	if (text.includes('"role" from "team_members"')) {
		return [[teamRole]]
	}
	if (text.includes('"user_id" from "team_members"')) {
		return [["user-1"]]
	}

	// the locked team row, and the team row's delete with no avatar key
	if (text.includes('"id" from "teams"')) {
		return [["team-1"]]
	}
	return text.startsWith('delete from "teams"') ? [[null]] : []
}

test("a competing removal retries successor selection under the team lock", async () => {
	// Both locking reads lose a race. The next check still finds a candidate.
	stubRedisClient()
	let locks = 0
	const queries = stubConnectionPool((query) => {
		const { text } = query
		if (!text.includes('from "team_members"')) {
			return toSoloTeamRows(query, "leader")
		}
		// Let the departing leader pass the initial membership check.
		if (text.startsWith('select "role"')) {
			return [["leader"]]
		}
		if (!text.includes('"role"')) {
			return [["user-1"], ["user-2"]]
		}

		// Find the oldest remaining member on the second attempt.
		if (text.endsWith("for update") && ++locks < 4) {
			return []
		}
		return [["user-2", "member"]]
	})
	expect((await deleteTeam("user-1", "team-1")).status).toBe("handedOver")
	expect(locks).toBe(4)

	// Bound every successor lock and promote once in the same transaction.
	const selections = queries.filter(({ text }) => text.includes('from "team_members"') && text.endsWith("for update"))
	expect(selections.every(({ text, values }) => text.includes(" limit ") && values.at(-1) === 1)).toBe(true)
	expect(queries.filter(({ text }) => text.startsWith('update "team_members"'))).toHaveLength(1)
})

test("a team deleted with nobody else on it purges its avatar, its page, and its Team Dashboard from the edge", async () => {
	// Hold object deletion until the request returns, then release it for the process-wide drain.
	const pendingDelete = Promise.withResolvers<void>()
	const fetchSpy = stubEdgePurge()
	stubRedisClient()
	spyOn(store, "deleteStoredObjects").mockReturnValue(pendingDelete.promise)
	stubConnectionPool((sentQuery) => toSoloTeamRows(sentQuery, "leader"))

	// the delete removes the team row and purges the team's three tags in one request
	expect(await deleteTeam("user-1", "team-1")).toEqual({ status: "deleted" })
	pendingDelete.resolve()
	expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith("/purge_cache"))).toHaveLength(1)
	expect(toPurgedTags(fetchSpy)).toEqual(["dashboard:teamDashboard:team-1", "team-avatar:team-1", "team:team-1"])
})

test("a deleted team's page and Team Dashboard copies go", async () => {
	// a leader alone on the team, with the copies' deletes watched
	stubEdgePurge()
	stubRedisClient()
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)
	stubConnectionPool((sentQuery) => toSoloTeamRows(sentQuery, "leader"))
	await deleteTeam("user-1", "team-1")
	expect(deleteRedisKeysSpy).toHaveBeenCalledWith(
		visitorPageCaches.toVisitorTeamPageKey("team-1"),
		visitorPageCaches.toVisitorDashboardPageKey({ dashboardKind: "teamDashboard", subjectId: "team-1" }),
	)
})

test("a member's delete purges nothing", async () => {
	const fetchSpy = stubEdgePurge()
	stubConnectionPool((sentQuery) => toSoloTeamRows(sentQuery, "member"))
	expect(await deleteTeam("user-1", "team-1")).toEqual({ status: "forbidden" })
	expect(toPurgedTags(fetchSpy)).toEqual([])
})
