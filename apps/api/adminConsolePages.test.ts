// admin console table tests: the page, the totals and the proxy spend that one read of the users table and the teams
// table makes

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as litellmProxy from "@carlnotes/models/litellmProxy"
import { loadAdminTeamTable, loadAdminUserTable } from "./adminConsolePages"

// the signal of a request nobody cancels
const { signal } = new AbortController()

// the proxy knows every key's spend
beforeEach(() => {
	spyOn(litellmProxy, "readLiteLLMSpends").mockImplementation(async (keys) => new Map(keys.map((key) => [key, 0.03])))
})

// put the connection pool and the proxy read back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// one group of the users totals: 206 blocked free users, or 411 free users who are not blocked, one with an override
function toPlanRoleTotalsRow(
	isAdminBlocked: boolean,
	userCount: number,
	budgetOverrideCents: number | null,
): unknown[] {
	const [topicCount, teamCount, attributedBytes, monthVariableCostCents] = [userCount, 0, userCount * 2, userCount * 3]
	return [
		...["free", "user", isAdminBlocked, userCount, topicCount, teamCount, attributedBytes],
		...[0, 0, 0, monthVariableCostCents, budgetOverrideCents === null ? 0 : 1, budgetOverrideCents ?? 0],
	]
}

// the users table's rows: the two groups, the ids of a page, and an account row for each id
function toUserTableRows({ text }: SentQuery): unknown[] {
	if (text.includes('group by "users"."plan"')) {
		return [toPlanRoleTotalsRow(true, 206, null), toPlanRoleTotalsRow(false, 411, 700)]
	}

	// the page's ids, out of id order
	if (text.startsWith('select "users"."id" from "users"')) {
		return [["user-2"], ["user-1"]]
	}
	return text.startsWith('select "id", "email"') ? ["user-1", "user-2"].map(toUserRow) : []
}

// a blocked user's row as the page's read selects it, with a key to bill
function toUserRow(userId: string): unknown[] {
	const [blockedAt, signedUpAt] = ["2026-12-01 00:00:00+00", "2026-11-01 00:00:00+00"]
	return [
		...[userId, `${userId}@example.com`, userId, "generated", null, "user"],
		...[blockedAt, "free", null, signedUpAt, null, `key-${userId}`],
	]
}

test("the users table's page is ordered, filtered and limited in the query, and its totals cover every page", async () => {
	const sentQueries = stubConnectionPool(toUserTableRows)
	const userTable = await loadAdminUserTable({ page: 2, pageSize: 50, sortKey: "cost", descending: "1" }, true, signal)

	// the page's rows keep the order that the query returned their ids in
	expect(userTable.users.map((user) => user.id)).toEqual(["user-2", "user-1"])
	expect(userTable.users.map((user) => user.monthVariableCostCents)).toEqual([3, 3])

	// the table's totals count the blocked users, and the console's own count every user
	expect(userTable.userTotals).toMatchObject({ userCount: 206, topicCount: 206, attributedBytes: 412 })
	expect(userTable.planCounts).toEqual([617, 0, 0, 0, 0, 0])
	expect(userTable.blockedUserCount).toBe(206)
	expect(userTable.storageAndCostTotals).toEqual({ attributedBytes: 1234, monthVariableCostCents: 1851 })

	// Keep whole-table totals and sorting off the underlying Resources and uploads.
	const totals = sentQueries.find((query) => query.text.includes('group by "users"."plan"'))
	expect(totals?.text).toContain('"user_storage_totals"')
	expect(totals?.text).not.toContain('"findings"')
	expect(totals?.text).not.toContain('"chat_attachments"')

	// one query reads the page's ids
	const userIdQueries = sentQueries.filter(({ text }) => text.startsWith('select "users"."id" from "users"'))
	expect(userIdQueries).toHaveLength(1)
	expect(userIdQueries[0]?.text).toContain('"admin_blocked_at" is not null')
	expect(userIdQueries[0]?.text).toContain("desc nulls last")
	expect(userIdQueries[0]?.values.slice(-2)).toEqual([50, 100])
})

test("a stale page offset falls back to the last page of users", async () => {
	const sentQueries = stubConnectionPool(toUserTableRows)
	await loadAdminUserTable({ page: 999, pageSize: 50 }, true, signal)
	const userIdQuery = sentQueries.find(({ text }) => text.startsWith('select "users"."id" from "users"'))
	expect(userIdQuery?.values.slice(-2)).toEqual([50, 200])
})

test("a budget override replaces the plan's budget in the users table's budget total", async () => {
	stubConnectionPool(toUserTableRows)
	const { userTotals: blockedTotals } = await loadAdminUserTable({}, true, signal)
	const { userTotals } = await loadAdminUserTable({}, false, signal)

	// every blocked user has the free plan's budget, and one of the others has an override
	const freePlanBudgetCents = blockedTotals.budgetCents / 206
	expect(freePlanBudgetCents).toBeGreaterThan(0)
	expect(userTotals.budgetCents).toBe(616 * freePlanBudgetCents + 700)
	expect(userTotals.budgetOverrideCount).toBe(1)
})

test("the users table asks the proxy once, and a failed read leaves the page's cost empty", async () => {
	stubConnectionPool(toUserTableRows)
	const readLiteLLMSpendsSpy = spyOn(litellmProxy, "readLiteLLMSpends").mockResolvedValue(null)
	const readLiteLLMKeySpendSpy = spyOn(litellmProxy, "readLiteLLMKeySpend")
	const userTable = await loadAdminUserTable({}, false, signal)

	// the page's keys go in one request, and no key is asked for alone
	expect(readLiteLLMSpendsSpy).toHaveBeenCalledTimes(1)
	expect(readLiteLLMSpendsSpy.mock.calls[0]?.[0].toSorted()).toEqual(["key-user-1", "key-user-2"])
	expect(readLiteLLMKeySpendSpy).not.toHaveBeenCalled()
	expect(userTable.users.map((user) => user.monthVariableCostCents)).toEqual([null, null])
	expect(userTable.userTotals.monthVariableCostCents).toBe(1851)
})

test("the teams table's page is ordered and limited in the query", async () => {
	// 120 teams, and a page of one
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith("select count(*)")) {
			return [[120, 60, 240, 120, 0, 0]]
		}

		// the page's id, and its team's row
		if (text.startsWith('select "teams"."id" from "teams"')) {
			return [["team-1"]]
		}
		return text.startsWith('select "id", "name"') ? [["team-1", "Team", true, "2026-11-01 00:00:00+00", null]] : []
	})
	const teamTable = await loadAdminTeamTable({ page: 1, pageSize: 50, sortKey: "members" }, signal)

	// the totals cover every team, and the page holds the one its query returned
	expect(teamTable.teamTotals).toMatchObject({ teamCount: 120, publicCount: 60, memberCount: 240 })
	expect(teamTable.teams.map((team) => team.teamId)).toEqual(["team-1"])
	const teamIdQuery = sentQueries.find(({ text }) => text.startsWith('select "teams"."id" from "teams"'))
	expect(teamIdQuery?.text).toContain('coalesce("member_count", 0) asc nulls last')
	expect(teamIdQuery?.values.slice(-2)).toEqual([50, 50])
})
