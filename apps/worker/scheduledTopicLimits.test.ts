// scheduled topic limit tests: the owners whose budget is spent, the daily Topics that run weekly past the daily scans
// cutoff and the cutoff cached in Redis, the limit loads' one set of queries for a page, and the free owners past the
// scheduled scans cutoff
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toDailySpendCutoffState } from "@carlnotes/db/dailySpendCutoffTestFixtures"
import * as monthlyBudgetCutoffs from "@carlnotes/db/monthlyBudgetCutoffs"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as litellm from "@carlnotes/models/litellm"
import { stubUnreachableProxy } from "@carlnotes/models/litellmTestFixtures"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	loadBudgetExhaustedOwnerIds,
	loadDailySpendCutoffOwnerIds,
	loadDailyTopicOnWeeklyScanIds,
	loadScheduledTopicLimits,
} from "./scheduledTopicLimits"
import { toScheduledTopic } from "./scheduledTopicTestFixtures"

// the real fetch and the proxy settings, kept before any test replaces them
const originalFetch = globalThis.fetch
const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])

// every test starts on an empty in-memory Redis, because an owner's key budget is read through its cache
beforeEach(() => {
	stubRedisClient()
})

// put each spied function, the connection pool's own query, the Redis client, the real fetch, and the proxy settings
// back after each test, whether its assertions pass or not
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	globalThis.fetch = originalFetch
	mock.restore()
	restoreEnvSettings()
})

// a sweep reads its Topics a page at a time, and an owner's Topics can be on several pages
test("an owner's key budget is read from the proxy once a minute, across pages", async () => {
	// two pages with owner-1's Topics, and a budget read that finds owner-1's budget spent
	const storedValueByKey = stubRedisClient()
	const budgetReadSpy = spyOn(litellm, "loadBudgetExhaustedUserIds").mockResolvedValue(new Set(["owner-1"]))
	expect(await loadBudgetExhaustedOwnerIds([toScheduledTopic("a", "owner-1")])).toEqual(new Set(["owner-1"]))
	expect(await loadBudgetExhaustedOwnerIds([toScheduledTopic("b", "owner-1")])).toEqual(new Set(["owner-1"]))

	// the second page read the first page's result from Redis
	expect(budgetReadSpy).toHaveBeenCalledTimes(1)
	expect(storedValueByKey.get("key-budget-exhausted:owner-1")).toBe("true")
})

// the page's owners are read together, no matter how many of each owner's Topics are scheduled.
// only an owner whose budget is spent is returned
test("the owners' budgets are read together, and only an owner whose budget is spent is returned", async () => {
	// three Topics of two owners, and a budget read that finds only owner-1's budget spent
	const scheduledTopics = [
		toScheduledTopic("a", "owner-1"),
		toScheduledTopic("b", "owner-1"),
		toScheduledTopic("c", "owner-2"),
	]
	const loadBudgetExhaustedUserIdsSpy = spyOn(litellm, "loadBudgetExhaustedUserIds").mockResolvedValue(
		new Set(["owner-1"]),
	)

	// only owner-1 is returned, and one read names each owner once
	expect(await loadBudgetExhaustedOwnerIds(scheduledTopics)).toEqual(new Set(["owner-1"]))
	expect(loadBudgetExhaustedUserIdsSpy.mock.calls).toEqual([[["owner-1", "owner-2"]]])
})

// an owner whose budget read fails, or who has no key yet, is left out
test("an owner whose budget read fails or who has no key is left out", async () => {
	// an owner with a key, and a proxy that cannot be reached
	stubConnectionPool(() => [["owner-1", "sk-owner"]])
	const fetchMock = stubUnreachableProxy()
	expect(await loadBudgetExhaustedOwnerIds([toScheduledTopic("a")])).toEqual(new Set())
	expect(fetchMock).toHaveBeenCalledTimes(1)

	// an owner with no key yet is left out, and that owner's budget is never read from the proxy
	stubRedisClient()
	stubConnectionPool(() => [])
	expect(await loadBudgetExhaustedOwnerIds([toScheduledTopic("a")])).toEqual(new Set())
	expect(fetchMock).toHaveBeenCalledTimes(1)
})

// a budget read that throws an error is reported once and stored nowhere, and no owner is returned
test("a budget read that throws an error is reported and leaves every owner out", async () => {
	const storedValueByKey = stubRedisClient()
	const reportErrorSpy = quietErrorReports()
	spyOn(litellm, "loadBudgetExhaustedUserIds").mockRejectedValue(new Error("connection lost"))

	// two owners whose budgets cannot be read
	const scheduledTopics = [toScheduledTopic("a", "owner-1"), toScheduledTopic("b", "owner-2")]
	expect(await loadBudgetExhaustedOwnerIds(scheduledTopics)).toEqual(new Set())
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(storedValueByKey.size).toBe(0)
})

// only the daily Topics of an owner past the daily scans cutoff are read for a Scan this week. a weekly Topic and an
// owner under the cutoff are never read
test("the daily Topics on weekly scans are those of owners past the cutoff that scanned this week", async () => {
	// owner-1 is past the daily scans cutoff and owner-2 is not, and topic a scanned this week
	stubRedisClient()
	const sentQueries = stubConnectionPool(() => [["a"]])
	spyOn(monthlyBudgetCutoffs, "loadDailyScansCutoffPassedByUserId").mockImplementation(
		async (ownerIds) => new Map(ownerIds.map((ownerId) => [ownerId, ownerId === "owner-1"])),
	)
	const scheduledTopics = [
		{ ...toScheduledTopic("a"), frequency: "daily" as const },
		{ ...toScheduledTopic("b"), frequency: "weekdays" as const },
		toScheduledTopic("c"),
		{ ...toScheduledTopic("d", "owner-2"), frequency: "daily" as const },
	]

	// one Scan read, for owner-1's daily Topics alone
	const dailyTopicOnWeeklyScanIds = await loadDailyTopicOnWeeklyScanIds(
		scheduledTopics,
		new Date("2026-10-20T00:00:00Z"),
	)
	expect(dailyTopicOnWeeklyScanIds).toEqual(new Set(["a"]))
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.values).toEqual(expect.arrayContaining(["a", "b", "succeeded"]))
	expect(sentQueries[0]?.values).not.toContain("d")
})

// the cutoff turns daily Scans weekly and never reaches a biweekly or a monthly Topic, so neither runs more often than
// its own slot
test("an owner past the cutoff keeps a biweekly and a monthly Topic at their own slots", async () => {
	// owner-1 is past the daily scans cutoff and holds only a biweekly and a monthly Topic
	stubRedisClient()
	const sentQueries = stubConnectionPool(() => [["a"]])
	const isCutoffPassedSpy = spyOn(monthlyBudgetCutoffs, "loadDailyScansCutoffPassedByUserId").mockResolvedValue(
		new Map([["owner-1", true]]),
	)
	const scheduledTopics = [
		{ ...toScheduledTopic("a"), frequency: "biweekly" as const },
		{ ...toScheduledTopic("b"), frequency: "monthly" as const },
	]

	// no cutoff read and no Scan read, so the sweep starts each only at its slot
	const now = new Date("2026-10-20T00:00:00Z")
	expect(await loadDailyTopicOnWeeklyScanIds(scheduledTopics, now)).toEqual(new Set())
	expect(isCutoffPassedSpy).not.toHaveBeenCalled()
	expect(sentQueries).toHaveLength(0)
})

// an owner's daily scans cutoff is cached in Redis, so a second sweep within the hour reads no cutoff
test("a second sweep within the hour reads no daily scans cutoff", async () => {
	// owner-1 is past the daily scans cutoff, and their daily topic a scanned this week
	const storedValueByKey = stubRedisClient()
	stubConnectionPool(() => [["a"]])
	const loadCutoffPassedSpy = spyOn(monthlyBudgetCutoffs, "loadDailyScansCutoffPassedByUserId").mockResolvedValue(
		new Map([["owner-1", true]]),
	)
	const scheduledTopics = [{ ...toScheduledTopic("a"), frequency: "daily" as const }]
	const now = new Date("2026-10-20T00:00:00Z")

	// both sweeps hold topic a to weekly, and only the first read the cutoff, which Redis caches for the owner and month
	expect(await loadDailyTopicOnWeeklyScanIds(scheduledTopics, now)).toEqual(new Set(["a"]))
	expect(await loadDailyTopicOnWeeklyScanIds(scheduledTopics, now)).toEqual(new Set(["a"]))
	expect(loadCutoffPassedSpy).toHaveBeenCalledTimes(1)
	expect(storedValueByKey.get("daily-scans-cutoff:2026-10:owner-1")).toBe("true")
})

// a cutoff read that throws an error is reported and cached nowhere, so the owner scans daily and the next sweep
// reads again
test("a failed daily scans cutoff read is reported, and the next sweep reads the cutoff again", async () => {
	// owner-1's cutoff read throws an error
	const storedValueByKey = stubRedisClient()
	const sentQueries = stubConnectionPool()
	const reportErrorSpy = quietErrorReports()
	const loadCutoffPassedSpy = spyOn(monthlyBudgetCutoffs, "loadDailyScansCutoffPassedByUserId").mockRejectedValue(
		new Error("connection lost"),
	)
	const scheduledTopics = [{ ...toScheduledTopic("a"), frequency: "daily" as const }]
	const now = new Date("2026-10-20T00:00:00Z")

	// each sweep runs topic a daily with no Scan read, reports the failure, and reads the cutoff again
	expect(await loadDailyTopicOnWeeklyScanIds(scheduledTopics, now)).toEqual(new Set())
	expect(await loadDailyTopicOnWeeklyScanIds(scheduledTopics, now)).toEqual(new Set())
	expect(loadCutoffPassedSpy).toHaveBeenCalledTimes(2)
	expect(reportErrorSpy).toHaveBeenCalledTimes(2)
	expect(sentQueries).toHaveLength(0)
	expect(storedValueByKey.size).toBe(0)
})

// the number of queries is the same for two owners as for a page of owners
test("the sweep's limit loads send the same queries for a page of owners as for two", async () => {
	spyOn(litellm, "loadBudgetExhaustedUserIds").mockResolvedValue(new Set())
	const countLimitQueries = async (ownerCount: number): Promise<number> => {
		stubRedisClient()
		const sentQueries = stubConnectionPool(() => [])
		const scheduledTopics = Array.from({ length: ownerCount }, (_, i) => ({
			...toScheduledTopic(`topic-${i}`, `owner-${i}`),
			frequency: "daily" as const,
		}))
		await loadScheduledTopicLimits(scheduledTopics, new Date("2026-10-20T00:00:00Z"))
		return sentQueries.length
	}
	expect(await countLimitQueries(200)).toBe(await countLimitQueries(2))
})

// below the scheduled scans cutoff, or with an unavailable state, no owner is read
test("no owner is read below the scheduled scans cutoff or with an unavailable state", async () => {
	const sentQueries = stubConnectionPool(() => [["owner-1"]])
	const scheduledTopics = [toScheduledTopic("a", "owner-1")]
	expect([...(await loadDailySpendCutoffOwnerIds(scheduledTopics, toDailySpendCutoffState(9_999)))]).toEqual([])
	expect([...(await loadDailySpendCutoffOwnerIds(scheduledTopics, { status: "unavailable" }))]).toEqual([])
	expect(sentQueries).toHaveLength(0)
})

// past the cutoff, one query returns the free owners who are not admins among the distinct owners
test("past the scheduled scans cutoff, one query returns the free owners among the scheduled Topics' owners", async () => {
	// two owners' Topics, of whom the database returns only the free one
	const sentQueries = stubConnectionPool(() => [["free-owner"]])
	const scheduledTopics = [
		toScheduledTopic("a", "free-owner"),
		toScheduledTopic("b", "free-owner"),
		toScheduledTopic("c", "paid-owner"),
	]
	const dailySpendCutoffOwnerIds = await loadDailySpendCutoffOwnerIds(scheduledTopics, toDailySpendCutoffState(10_000))

	// one query over the distinct owners, filtered to the free plan without admins
	expect([...dailySpendCutoffOwnerIds]).toEqual(["free-owner"])
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.values).toEqual(expect.arrayContaining(["free-owner", "paid-owner", "free"]))
	expect(sentQueries[0]?.text).toContain(`"users"."role" <> 'admin'`)
})

// a failed read is reported and pauses no owner
test("a failed free owner read is reported and pauses no owner", async () => {
	stubConnectionPool(() => {
		throw new Error("connection lost")
	})
	const reportErrorSpy = quietErrorReports()
	const dailySpendCutoffOwnerIds = await loadDailySpendCutoffOwnerIds(
		[toScheduledTopic("a", "owner-1")],
		toDailySpendCutoffState(10_000),
	)
	expect([...dailySpendCutoffOwnerIds]).toEqual([])
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
})
