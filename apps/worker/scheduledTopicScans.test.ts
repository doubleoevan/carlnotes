// scheduled topic scan tests: starting the scheduled Topics' Scans and each skip, the stop at a Temporal server that
// cannot be reached, and the topic sweep summary
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { SCHEDULED_SCAN_SPENT_BUDGET_REASON } from "@carlnotes/contracts/scanFailure"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as quotas from "@carlnotes/db/quotas"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as scan from "@carlnotes/pipeline/scan"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import * as monitoring from "@carlnotes/server/monitoring"
import { emptyTopicSweepSummary } from "./scheduledTopicScans"
import { STARTED_TOPIC_SCAN_START, startScheduledTestPage, toScheduledTopic } from "./scheduledTopicTestFixtures"

// the slot that a scheduled Topic's Scan records
const SCHEDULED_SLOT_AT = new Date("2026-12-14T17:00:00Z")

// put each spied function and the connection pool's own query back after each test, whether its assertions pass or not
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// one owner's remaining scan count is read once, and each start lowers the sweep's copy of that count
test("ten scheduled topics of one owner with two remaining scans read the quota once, start two, and skip eight", async () => {
	// ten weekly topics of one owner, and the counts that the spies record
	const scheduledTopics = Array.from({ length: 10 }, (_, index) => toScheduledTopic(`topic-${index}`))
	let remainingScanCountLoadCount = 0
	const startedTopicIds: string[] = []

	// a quota read that counts its calls, and a start that always succeeds
	spyOn(quotas, "scansRemainingToday").mockImplementation(async () => {
		remainingScanCountLoadCount++
		return 2
	})
	spyOn(scan, "startTopicScan").mockImplementation(async (topicId): Promise<scan.TopicScanStart> => {
		startedTopicIds.push(topicId)
		return STARTED_TOPIC_SCAN_START
	})

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics,
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
	})

	// one read, two starts, eight skipped over quota
	expect(remainingScanCountLoadCount).toBe(1)
	expect(startedTopicIds).toEqual(["topic-0", "topic-1"])
	expect(topicSweepSummary).toEqual({
		scheduled: 10,
		started: 2,
		skippedWaitingScan: 0,
		skippedOverDailySpendCutoff: 0,
		skippedOverQuota: 8,
		skippedOverDailyLimit: 0,
		skippedOverDailyScanCutoff: 0,
		skippedOverBudget: 0,
		skippedOverBacklog: 0,
		skippedTemporalOutage: 0,
		failed: 0,
		longestWaitMinutes: 0,
	})
})

// a sweep starts no more Scans than the backlog allows, and leaves the rest due for the next sweep
test("a sweep past its dispatchable scan count leaves the remaining topics for the next sweep", async () => {
	// five topics of one owner with plenty of quota, and room to start two
	const scheduledTopics = Array.from({ length: 5 }, (_, index) => toScheduledTopic(`topic-${index}`))
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(10)
	const startedTopicIds: string[] = []
	spyOn(scan, "startTopicScan").mockImplementation(async (topicId): Promise<scan.TopicScanStart> => {
		startedTopicIds.push(topicId)
		return STARTED_TOPIC_SCAN_START
	})

	// two start, three wait for the next sweep
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics,
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
		dispatchableScanCount: 2,
	})
	expect(startedTopicIds).toEqual(["topic-0", "topic-1"])
	expect(topicSweepSummary.started).toBe(2)
	expect(topicSweepSummary.skippedOverBacklog).toBe(3)
})

// a sweep whose lease is lost mid-run starts no further Scan and rejects with the lease's error
test("a sweep whose lease is lost stops before its next topic", async () => {
	// three topics of one owner, and a start that aborts the sweep's lease after the first Scan starts
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(10)
	const leaseAbortController = new AbortController()
	const startedTopicIds: string[] = []
	spyOn(scan, "startTopicScan").mockImplementation(async (topicId): Promise<scan.TopicScanStart> => {
		startedTopicIds.push(topicId)
		leaseAbortController.abort(new Error("the scheduled-scan-sweep lease was lost while its task ran"))
		return STARTED_TOPIC_SCAN_START
	})

	// the sweep rejects with the lease's error, having started only the first Topic's Scan
	const sweepPromise = startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("topic-0"), toScheduledTopic("topic-1"), toScheduledTopic("topic-2")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
		signal: leaseAbortController.signal,
	})
	await expect(sweepPromise).rejects.toThrow("lease was lost")
	expect(startedTopicIds).toEqual(["topic-0"])
})

// a scan that Temporal reports as already running spends no quota, and a start that throws an error counts as failed
test("a running scan spends nothing and a failed start is counted", async () => {
	// a busy topic and a broken topic under one owner with one remaining scan, and a quiet console
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(1)
	spyOn(scan, "startTopicScan").mockImplementation(async (topicId): Promise<scan.TopicScanStart> => {
		if (topicId === "broken") {
			throw new Error("temporal unreachable")
		}
		return { status: "running" }
	})

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("busy"), toScheduledTopic("broken")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
	})

	// the busy topic spends nothing and the broken topic counts as failed
	expect(topicSweepSummary).toEqual({
		scheduled: 2,
		started: 0,
		skippedWaitingScan: 0,
		skippedOverDailySpendCutoff: 0,
		skippedOverQuota: 0,
		skippedOverDailyLimit: 0,
		skippedOverDailyScanCutoff: 0,
		skippedOverBudget: 0,
		skippedOverBacklog: 0,
		skippedTemporalOutage: 0,
		failed: 1,
		longestWaitMinutes: 0,
	})
})

// every later start would wait out its own deadline against the same server, so the first such failure ends the starts
test("a start that cannot reach Temporal is the sweep's last attempt, and it is reported once", async () => {
	// three topics of one owner with plenty of quota, and a start that never connects
	spyOn(console, "error").mockImplementation(() => {})
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(10)
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const connectFailure = new temporalClient.TemporalConnectError(new Error("Failed to connect before the deadline"))
	const startTopicScanSpy = spyOn(scan, "startTopicScan").mockRejectedValue(connectFailure)

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("topic-0"), toScheduledTopic("topic-1"), toScheduledTopic("topic-2")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
	})

	// one attempt and one report, and the two Topics after it stay scheduled
	expect(startTopicScanSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy.mock.calls[0]?.slice(1)).toEqual(["scheduled-scan", { topicId: "topic-0", ownerId: "owner-1" }])
	expect(topicSweepSummary).toMatchObject({ started: 0, failed: 1, skippedTemporalOutage: 2 })
})

test("an unreachable start saves earlier spent slots and isolates a rejected row", async () => {
	// Reject a batch and just one of its individual retries.
	const queries = stubConnectionPool(({ text, values }) => {
		if (text.startsWith('insert into "scans"') && values.includes("removed")) {
			throw new Error("Topic gone")
		}
		return []
	})
	// Record cache invalidations and errors without logging the expected failures.
	const clear = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const report = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})

	// Stop after two spent slots and before a third.
	const failure = new temporalClient.TemporalConnectError(new Error("connection failed"))
	spyOn(scan, "startTopicScan").mockRejectedValue(failure)
	const summary = await startScheduledTestPage({
		scheduledTopics: [
			// Keep one good slot between the removed Topic and the outage.
			toScheduledTopic("removed"),
			toScheduledTopic("saved"),
			toScheduledTopic("outage", "other"),
			toScheduledTopic("later"),
		],
		// Give both owners enough quota.
		remainingScanCountByOwner: new Map([
			["owner-1", 5],
			["other", 5],
		]),
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(["owner-1"]),
	})

	// Count both spent slots and invalidate the saved row only.
	expect(summary).toMatchObject({ skippedOverBudget: 2, failed: 1, skippedTemporalOutage: 1 })
	expect(queries.filter((query) => query.text.startsWith("insert"))).toHaveLength(3)
	expect(clear.mock.calls).toEqual([["scan", "saved"]])
	expect(report.mock.calls.map((call) => call[2])).toEqual([
		{ topicId: "outage", ownerId: "other" },
		{ topicId: "removed", ownerId: "owner-1" },
	])
})

// an owner whose budget is spent gets a failed Scan row for each Topic instead of a started Scan
test("each Topic whose owner's budget is spent saves a failed Scan with the budget reason and starts nothing", async () => {
	// owner-1's budget is spent and owner-2's is not, and both have scans left today
	const sentQueries = stubConnectionPool()
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const startTopicScanSpy = spyOn(scan, "startTopicScan").mockResolvedValue(STARTED_TOPIC_SCAN_START)

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [
			toScheduledTopic("a", "owner-1"),
			toScheduledTopic("b", "owner-1"),
			toScheduledTopic("c", "owner-2"),
		],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(["owner-1"]),
		scheduledSlotAtByTopicId: new Map([
			["a", SCHEDULED_SLOT_AT],
			["c", SCHEDULED_SLOT_AT],
		]),
	})

	// owner-2's Topic starts for its slot, and owner-1's two Topics are counted over budget
	expect(startTopicScanSpy.mock.calls).toEqual([["c", "owner-2", "scheduled", SCHEDULED_SLOT_AT]])
	expect(topicSweepSummary).toEqual({
		scheduled: 3,
		started: 1,
		skippedWaitingScan: 0,
		skippedOverDailySpendCutoff: 0,
		skippedOverQuota: 0,
		skippedOverDailyLimit: 0,
		skippedOverDailyScanCutoff: 0,
		skippedOverBudget: 2,
		skippedOverBacklog: 0,
		skippedTemporalOutage: 0,
		failed: 0,
		longestWaitMinutes: 0,
	})

	// each of owner-1's Topics saved one failed Scan with the budget reason, which records the slot it names
	const scanInserts = sentQueries.filter((sentQuery) => sentQuery.text.startsWith('insert into "scans"'))
	expect(scanInserts).toHaveLength(1)
	const values = scanInserts[0]?.values ?? []
	expect(values).toEqual(expect.arrayContaining(["a", "b", "owner-1", "failed", SCHEDULED_SCAN_SPENT_BUDGET_REASON]))
	expect(values.filter((value) => value === SCHEDULED_SCAN_SPENT_BUDGET_REASON)).toHaveLength(2)
	expect(values.filter((value) => value === SCHEDULED_SLOT_AT.toISOString())).toHaveLength(1)
	expect(values.indexOf(SCHEDULED_SLOT_AT.toISOString())).toBeLessThan(values.indexOf("b"))

	// each failed Scan clears its Topic's scan status copy
	expect(clearStatusReadsSpy.mock.calls).toEqual([
		["scan", "a"],
		["scan", "b"],
	])
})

// the daily scan limit is checked before the budget. a Topic over its owner's daily scan limit saves no failed Scan
test("a Topic over its owner's daily scan limit saves no failed Scan", async () => {
	// an owner with no scans left today whose budget is also spent
	const sentQueries = stubConnectionPool()
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(0)

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("a")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(["owner-1"]),
	})

	// the Topic is counted over quota, and nothing was written
	expect(topicSweepSummary).toMatchObject({ skippedOverQuota: 1, skippedOverBudget: 0 })
	expect(sentQueries).toHaveLength(0)
})

// the daily topic limit is checked before the budget.
// a daily Topic past its owner's daily topic limit saves no failed Scan
test("a daily Topic past its owner's daily topic limit saves no failed Scan", async () => {
	// a daily Topic outside its owner's allowance, whose owner has scans left today and a spent budget
	const sentQueries = stubConnectionPool()
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const dailyTopic = { ...toScheduledTopic("a"), frequency: "daily" as const }

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [dailyTopic],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(["owner-1"]),
	})

	// the Topic is counted past the daily topic limit, and nothing was written
	expect(topicSweepSummary).toMatchObject({ skippedOverDailyLimit: 1, skippedOverBudget: 0 })
	expect(sentQueries).toHaveLength(0)
})

// a Topic whose owner's budget is spent saves no failed Scan if the Topic has a Scan that is still running
test("a Topic with a running Scan saves no failed Scan, even if its owner's budget is spent", async () => {
	// Return the running Scan's Topic and enough quota for another Scan.
	const sentQueries = stubConnectionPool(() => [["a"]])
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const startTopicScanSpy = spyOn(scan, "startTopicScan")

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("a")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(["owner-1"]),
	})

	// the Topic's running Scans were read, nothing was inserted or started, and the Topic is counted nowhere
	expect(sentQueries.map((sentQuery) => sentQuery.text.split(" ")[0])).toEqual(["select"])
	expect(sentQueries[0]?.text).toContain('"scans"."topic_id" in ($1) and "scans"."status" = $2')
	expect(sentQueries[0]?.values).toEqual(expect.arrayContaining(["a", "running"]))
	expect(startTopicScanSpy).not.toHaveBeenCalled()
	expect(topicSweepSummary).toMatchObject({ started: 0, skippedOverBudget: 0, failed: 0 })
})

// a daily Topic that runs weekly and already scanned this week waits, and is counted past the daily scans cutoff
test("a daily Topic that runs weekly and scanned this week starts no Scan", async () => {
	// a daily Topic within its owner's allowance, whose owner has scans left today
	stubConnectionPool()
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const startTopicScanSpy = spyOn(scan, "startTopicScan")
	const dailyTopic = { ...toScheduledTopic("a"), frequency: "daily" as const }

	// start the scheduled Topics' Scans with the Topic running weekly
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [dailyTopic],
		dailyTopicIdsByOwner: new Map([["owner-1", new Set(["a"])]]),
		dailyTopicOnWeeklyScanIds: new Set(["a"]),
		budgetExhaustedOwnerIds: new Set(),
	})

	// the Topic is counted past the daily scans cutoff, and nothing started
	expect(topicSweepSummary).toMatchObject({ started: 0, skippedOverDailyScanCutoff: 1 })
	expect(startTopicScanSpy).not.toHaveBeenCalled()
})

// past the scheduled scans cutoff a free owner's Topic writes no row and stays scheduled, while a paid owner's starts
test("a Topic of an owner past the scheduled scans cutoff writes no Scan row, and a paid owner's Topic starts", async () => {
	// a free owner's Topic and a paid owner's Topic, with plenty of quota
	const sentQueries = stubConnectionPool()
	const scansRemainingTodaySpy = spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const startTopicScanSpy = spyOn(scan, "startTopicScan").mockResolvedValue(STARTED_TOPIC_SCAN_START)

	// start the scheduled Topics' Scans with the free owner past the cutoff
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("free-topic", "free-owner"), toScheduledTopic("paid-topic", "paid-owner")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
		dailySpendCutoffOwnerIds: new Set(["free-owner"]),
	})

	// only the paid owner's Topic reads its quota and starts, and the free owner's Topic wrote nothing
	expect(scansRemainingTodaySpy.mock.calls).toEqual([["paid-owner"]])
	expect(startTopicScanSpy.mock.calls.map(([topicId]) => topicId)).toEqual(["paid-topic"])
	expect(sentQueries).toHaveLength(0)
	expect(topicSweepSummary).toMatchObject({ started: 1, skippedOverDailySpendCutoff: 1 })
})

// once the day turns the cutoff owner set is empty, so the same free owner's Topic starts on the next sweep
test("a free owner's Topic starts on the first sweep after the day turns", async () => {
	// the free owner's Topic, with plenty of quota
	spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const startTopicScanSpy = spyOn(scan, "startTopicScan").mockResolvedValue(STARTED_TOPIC_SCAN_START)

	// a new day's sweep finds no owner past the cutoff
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("free-topic", "free-owner")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
		dailySpendCutoffOwnerIds: new Set(),
	})
	expect(startTopicScanSpy.mock.calls.map(([topicId]) => topicId)).toEqual(["free-topic"])
	expect(topicSweepSummary).toMatchObject({ started: 1, skippedOverDailySpendCutoff: 0 })
})

// a Topic whose first scan still waits is never taken as a scheduled Scan
test("a Topic whose first scan waits is not taken as a scheduled Scan", async () => {
	// a Topic whose first scan still waits
	const scansRemainingTodaySpy = spyOn(quotas, "scansRemainingToday").mockResolvedValue(5)
	const startTopicScanSpy = spyOn(scan, "startTopicScan")

	// start the scheduled Topics' Scans
	const topicSweepSummary = await startScheduledTestPage({
		scheduledTopics: [toScheduledTopic("waiting-topic")],
		dailyTopicIdsByOwner: new Map(),
		budgetExhaustedOwnerIds: new Set(),
		waitingScanTopicIds: new Set(["waiting-topic"]),
	})

	// nothing is read or started, and the Topic counts as waiting
	expect(scansRemainingTodaySpy).not.toHaveBeenCalled()
	expect(startTopicScanSpy).not.toHaveBeenCalled()
	expect(topicSweepSummary).toMatchObject({ started: 0, skippedWaitingScan: 1 })
})

// the sweep hands each Scan to Temporal and does not wait, so its summary count starts
test("a topic sweep summary counts starts instead of outcomes", () => {
	const topicSweepSummary = emptyTopicSweepSummary(1)
	expect(Object.keys(topicSweepSummary).sort()).toEqual([
		"failed",
		"longestWaitMinutes",
		"scheduled",
		"skippedOverBacklog",
		"skippedOverBudget",
		"skippedOverDailyLimit",
		"skippedOverDailyScanCutoff",
		"skippedOverDailySpendCutoff",
		"skippedOverQuota",
		"skippedTemporalOutage",
		"skippedWaitingScan",
		"started",
	])
})
