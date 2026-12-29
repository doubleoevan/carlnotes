import { Database } from "bun:sqlite"
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toLastCompletedUtcDay } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool, toSqliteRows } from "@carlnotes/db/connectionPoolStub"
import { openSubjectDashboardBudget } from "@carlnotes/db/dashboardAiSummaryBudget"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "@carlnotes/db/redisClientStub"
import { takeDashboardAiSummaryAllowance, takePlatformAiSummaryAllowance } from "./dashboardAiSummary"

afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// let the public build finish before exercising the shared spending limit
async function startSubjectBudget(): Promise<void> {
	stubRedisClient()
	stubConnectionPool(() => [["claimed"]])
	await openSubjectDashboardBudget(toLastCompletedUtcDay())
}

test("a Dashboard past its own daily allowance gets no AI summary, and another Dashboard still does", async () => {
	await startSubjectBudget()
	const rebuiltDashboard = { dashboardKind: "teamDashboard", subjectId: "team-1" } as const
	const otherDashboard = { dashboardKind: "topicDashboard", subjectId: "user-1" } as const

	// allow six attempts across both access levels of the rebuilt Dashboard
	const subjectAllowances = []
	for (let i = 0; i < 7; i++) {
		subjectAllowances.push(await takeDashboardAiSummaryAllowance(rebuiltDashboard))
	}
	expect(subjectAllowances.filter((allowance) => typeof allowance === "function")).toHaveLength(6)
	expect(subjectAllowances[6]).toBe("dashboardLimitReached")
	expect(await takeDashboardAiSummaryAllowance(otherDashboard)).toBeFunction()
})

test("public requests and subject retries share one two-dollar ceiling even while calls are in flight", async () => {
	// hold 390 calls at $0.005120 each without any receipts
	await startSubjectBudget()
	const subject = { dashboardKind: "teamDashboard", subjectId: "team-2" } as const
	expect(await takeDashboardAiSummaryAllowance(subject)).toBeFunction()
	expect(await takeDashboardAiSummaryAllowance(subject)).toBeFunction()
	// race public reservations against the two subject holds
	const publicReservations = await Promise.all(Array.from({ length: 389 }, takePlatformAiSummaryAllowance))
	expect(publicReservations.filter(Boolean)).toHaveLength(388)
	expect(await takeDashboardAiSummaryAllowance(subject)).toBe("sharedBudgetUnavailable")
	// release only the unused part, once, even if the receipt arrives twice
	const settleRequestCost = publicReservations[0]
	if (!settleRequestCost) {
		throw new Error("Expected a reservation")
	}
	// repeat the same receipt to simulate duplicate delivery
	await settleRequestCost(0.001)
	await settleRequestCost(0.001)
	expect(await takePlatformAiSummaryAllowance()).toBeFunction()
	expect(await takePlatformAiSummaryAllowance()).toBeNull()
})

test("a disconnected worker cannot spend an allowance on its own", async () => {
	stubUnreachableRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	expect(await takePlatformAiSummaryAllowance()).toBeNull()
	expect(await takeDashboardAiSummaryAllowance({ dashboardKind: "teamDashboard", subjectId: "team-2" })).toBe(
		"sharedBudgetUnavailable",
	)
})

test("a lost Redis balance never gives either Dashboard a second daily budget", async () => {
	// allow only the first attempt to initialize this UTC day
	const redisValues = stubRedisClient()
	using leaseDatabase = new Database(":memory:")
	leaseDatabase.run("create table job_leases (name text primary key,holder_id text,taken_at text,expires_at text)")
	const leaseQueries = stubConnectionPool(({ text, values }) =>
		toSqliteRows(leaseDatabase, { text: text.replaceAll("now()", "CURRENT_TIMESTAMP"), values }),
	)
	// record one durable claim for the entire day
	const lastDay = toLastCompletedUtcDay()
	expect(await openSubjectDashboardBudget(lastDay)).toBe(true)
	expect(await takePlatformAiSummaryAllowance()).toBeFunction()
	expect(leaseQueries).toHaveLength(1)
	expect(leaseQueries[0]?.text).toContain('insert into "job_leases"')
	// simulate eviction and another scheduled build
	redisValues.clear()
	expect(await openSubjectDashboardBudget(lastDay)).toBe(false)
	expect(await takePlatformAiSummaryAllowance()).toBeNull()
	expect(await takeDashboardAiSummaryAllowance({ dashboardKind: "teamDashboard", subjectId: "limited" })).toBe(
		"sharedBudgetUnavailable",
	)

	// permit only a later day to take over the same row
	expect(await openSubjectDashboardBudget("2099-06-02")).toBe(true)
	expect(await openSubjectDashboardBudget(lastDay)).toBe(false)
})
