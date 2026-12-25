// scan tests: toScanSummary self-checks and the source results it credits, what scanTopic does with a Scan row if the
// workflow start is rejected or fails, and which Scan rows failUnstartedScan marks failed
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { scans } from "@carlnotes/db/schema/scans"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import { toScanSummary } from "./ingest/index"
import type { NewResource } from "./ingest/ingester"
import { failUnstartedScan, scanTopic, startTopicScan, stopTopicScan } from "./scan"
import * as scanWorkflowClient from "./scanWorkflowClient"

// the connection pool's own query, put back after each test along with the spies
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// an open Scan row with only its id set
const OPEN_SCAN = { id: "scan-1" } as typeof scans.$inferSelect

// a start that Temporal rejects as already running keeps an existing row and marks that row dispatched.
// a row that the caller opened is deleted
test("a rejected start keeps an existing Scan row and marks that row dispatched, and deletes a row that the caller opened", async () => {
	// a workflow start that is rejected as already running
	spyOn(scanWorkflowClient, "startTopicScanWorkflow").mockResolvedValue({ status: "running" })
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()

	// an existing row gets a dispatchedAt and is never deleted
	const existingRowSentQueries = stubConnectionPool()
	expect(await scanTopic(OPEN_SCAN, "topic-1", "owner-1", "creation", true)).toEqual({ status: "running" })
	expect(existingRowSentQueries).toHaveLength(1)
	expect(existingRowSentQueries[0]?.text).toStartWith('update "scans" set "dispatched_at" = $1')
	expect(existingRowSentQueries[0]?.values).toContain("scan-1")
	expect(clearStatusReadsSpy).toHaveBeenCalledWith("scan", "topic-1")

	// a row that the caller opened is deleted
	const openedRowSentQueries = stubConnectionPool()
	expect(await scanTopic(OPEN_SCAN, "topic-1", "owner-1", "manual")).toEqual({ status: "running" })
	expect(openedRowSentQueries).toHaveLength(1)
	expect(openedRowSentQueries[0]?.text).toStartWith('delete from "scans"')
	expect(openedRowSentQueries[0]?.values).toEqual(["scan-1"])
})

// if the start throws an error, scanTopic keeps an existing row, sends no query, and throws the same error
test("a start that throws an error keeps an existing Scan row and sends no query", async () => {
	spyOn(scanWorkflowClient, "startTopicScanWorkflow").mockRejectedValue(new Error("temporal unreachable"))
	const sentQueries = stubConnectionPool()
	await expect(scanTopic(OPEN_SCAN, "topic-1", "owner-1", "creation", true)).rejects.toThrow("temporal unreachable")
	expect(sentQueries).toEqual([])
})

// a start that hit its deadline may have started the workflow, so even a row the caller opened is kept for the sweep
test("a start that hits its deadline keeps the row the caller opened", async () => {
	// a start rejected with the gRPC deadline error that the Temporal client throws, code 4 being DEADLINE_EXCEEDED
	const deadlineError = Object.assign(new Error("deadline"), { code: 4, details: "", metadata: {} })
	const startTopicScanWorkflowSpy = spyOn(scanWorkflowClient, "startTopicScanWorkflow").mockRejectedValue(deadlineError)

	// the deadline keeps the row, sending no query
	const deadlineSentQueries = stubConnectionPool()
	await expect(scanTopic(OPEN_SCAN, "topic-1", "owner-1", "manual")).rejects.toThrow("deadline")
	expect(deadlineSentQueries).toEqual([])

	// any other failure deletes the row the caller opened
	startTopicScanWorkflowSpy.mockRejectedValue(new Error("temporal unreachable"))
	const failedSentQueries = stubConnectionPool()
	await expect(scanTopic(OPEN_SCAN, "topic-1", "owner-1", "manual")).rejects.toThrow("temporal unreachable")
	expect(failedSentQueries[0]?.text).toStartWith('delete from "scans"')
})

// the update matches only a running Scan that is not manual, never dispatched, and never picked up
test("failUnstartedScan marks failed only a running Scan that is not manual, not dispatched, and not picked up", async () => {
	// the update fails the Topic's Scan
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const sentQueries = stubConnectionPool(() => [["topic-1"]])
	await failUnstartedScan("scan-1", "the failure reason")
	expect(clearStatusReadsSpy).toHaveBeenCalledWith("scan", "topic-1")

	// one update saves the status, the reason, and the finish time
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toStartWith('update "scans" set "status" = $1, "error" = $2, "finished_at" = $3')

	// the update names each condition of an unstarted Scan
	expect(sentQueries[0]?.text).toContain('"scans"."status" = $')
	expect(sentQueries[0]?.text).toContain('"scans"."is_manual" = $')
	expect(sentQueries[0]?.text).toContain('"scans"."dispatched_at" is null')
	expect(sentQueries[0]?.text).toContain('"scans"."picked_up_at" is null')
	expect(sentQueries[0]?.values).toEqual(
		expect.arrayContaining(["failed", "the failure reason", "scan-1", "running", false]),
	)
})

// a waiting Scan with no workflow is saved as stopped, and the stop reads as cancelled
test("stopTopicScan saves a waiting Scan as stopped and returns cancelled when no workflow is running", async () => {
	spyOn(scanWorkflowClient, "cancelTopicScanWorkflow").mockResolvedValue({ status: "idle" })
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const sentQueries = stubConnectionPool(() => [["scan-1"]])
	expect((await stopTopicScan("topic-1")).status).toBe("cancelled")
	expect(clearStatusReadsSpy).toHaveBeenCalledWith("scan", "topic-1")

	// the update saves the stop the way the workflow does, on a running row that was never dispatched or picked up
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toStartWith('update "scans" set "status" = $1, "finished_at" = $2, "stopped_at" = $3')
	expect(sentQueries[0]?.text).toContain('"scans"."dispatched_at" is null')
	expect(sentQueries[0]?.text).toContain('"scans"."picked_up_at" is null')
	expect(sentQueries[0]?.values).toEqual(expect.arrayContaining(["succeeded", "topic-1", "running"]))
})

// a Topic with no waiting Scan and no running workflow has nothing to stop
test("stopTopicScan returns idle when no waiting Scan and no workflow is running", async () => {
	spyOn(scanWorkflowClient, "cancelTopicScanWorkflow").mockResolvedValue({ status: "idle" })
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	stubConnectionPool()
	expect(await stopTopicScan("topic-1")).toEqual({ status: "idle" })

	// no waiting Scan stopped, so the Topic's scan status copy stays
	expect(clearStatusReadsSpy).not.toHaveBeenCalled()
})

// a scheduled Scan records its slot, and a manual and a first Scan record none whatever they are passed
test("startTopicScan records the Scheduled Slot of a scheduled Scan alone", async () => {
	// a start that succeeds, over a Topic with no open row
	spyOn(scanWorkflowClient, "startTopicScanWorkflow").mockResolvedValue({
		status: "started",
		whenFinished: async () => {},
	})
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const scheduledSlotAt = new Date("2026-12-11T17:00:00Z")

	// the values of the insert that each trigger sends
	async function toInsertValues(trigger: "scheduled" | "manual" | "creation"): Promise<unknown[]> {
		const sentQueries = stubConnectionPool((sentQuery) => (sentQuery.text.startsWith("select") ? [] : [["scan-1"]]))
		await startTopicScan("topic-1", "owner-1", trigger, scheduledSlotAt)

		// the scans insert names the slot column
		const insert = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "scans"'))
		expect(insert?.text).toContain('"scheduled_slot_at"')
		return insert?.values ?? []
	}
	expect(await toInsertValues("scheduled")).toContain(scheduledSlotAt.toISOString())
	expect(await toInsertValues("manual")).not.toContain(scheduledSlotAt.toISOString())
	expect(await toInsertValues("creation")).not.toContain(scheduledSlotAt.toISOString())
})

// a manual start that takes an open scheduled row keeps the slot that row records, and a scheduled start sets its own
test("startTopicScan keeps a taken row's Scheduled Slot unless the start is scheduled", async () => {
	// a start that succeeds, over a Topic with an open row that no workflow runs yet
	spyOn(scanWorkflowClient, "startTopicScanWorkflow").mockResolvedValue({
		status: "started",
		whenFinished: async () => {},
	})
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const scheduledSlotAt = new Date("2026-12-11T17:00:00Z")

	// the set clause and values of the update that takes the open row for each trigger
	async function toTakenRowUpdate(trigger: "scheduled" | "manual"): Promise<{ setClause: string; values: unknown[] }> {
		const sentQueries = stubConnectionPool(() => [["scan-1"]])
		await startTopicScan("topic-1", "owner-1", trigger, scheduledSlotAt)
		const update = sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "scans" set "owner_id"'))
		return { setClause: update?.text.split(" where ")[0] ?? "", values: update?.values ?? [] }
	}

	// a manual start leaves the slot alone, and a scheduled one sets its own
	const manualUpdate = await toTakenRowUpdate("manual")
	expect(manualUpdate.setClause).toContain('"is_manual"')
	expect(manualUpdate.setClause).not.toContain('"scheduled_slot_at"')
	const scheduledUpdate = await toTakenRowUpdate("scheduled")
	expect(scheduledUpdate.setClause).toContain('"scheduled_slot_at"')
	expect(scheduledUpdate.values).toContain(scheduledSlotAt.toISOString())
})

// a fake Resource with just the url and resource kind
function resource(url: string): NewResource {
	return { url, kind: "read" }
}

// the label and duration of a Source outcome, for the tests that read neither
const UNREAD_OUTCOME_FIELDS = { label: "a source", durationMs: 0 }

// counts dedupe across Sources, cost sums only the successful Sources, and a failure among successes still succeeds
test("toScanSummary aggregates deduped counts, summed cost, and a succeeded status", () => {
	const summary = toScanSummary([
		{
			status: "ok",
			sourceId: "s1",
			sourceKind: "rss",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://a"), resource("https://b")],
			costDollars: 0.5,
		},
		{
			status: "ok",
			sourceId: "s2",
			sourceKind: "search",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://a")],
			costDollars: 0.25,
		},
		{ status: "failed", sourceId: "s3", sourceKind: "reddit", ...UNREAD_OUTCOME_FIELDS, reason: "oauth 403, rss 403" },
	])

	// two unique urls found, the two successful costs are summed, and succeeds despite the one failure
	expect(summary.foundCount).toBe(2)
	expect(summary.costDollars).toBe(0.75)

	// the failed Source is traced with its reason, and the Scan still succeeds
	expect(summary.status).toBe("succeeded")
	expect(summary.problemSources).toEqual([{ sourceId: "s3", status: "failed", reason: "oauth 403, rss 403" }])
})

// a Scan fails only when a Source errored and none succeeded
test("toScanSummary reports failed when every Source that ran threw", () => {
	// aggregate two failed outcomes
	const summary = toScanSummary([
		{ status: "failed", sourceId: "s1", sourceKind: "rss", ...UNREAD_OUTCOME_FIELDS, reason: "feed returned 404" },
		{
			status: "failed",
			sourceId: "s2",
			sourceKind: "search",
			...UNREAD_OUTCOME_FIELDS,
			reason: "EXA_API_KEY is not set",
		},
	])
	expect(summary.status).toBe("failed")
})

// a skipped source is not a failure, but it is recorded, so a skipped source doesn't hide in a succeeded scan
test("toScanSummary records skipped Sources without failing the scan", () => {
	const summary = toScanSummary([
		{ status: "skipped", sourceId: "s1", sourceKind: "composio", ...UNREAD_OUTCOME_FIELDS },
	])

	// the scan succeeds and the row names what went unread
	expect(summary.status).toBe("succeeded")
	expect(summary.problemSources).toEqual([{ sourceId: "s1", status: "skipped" }])
})

// a Source that ran its primary path cleanly leaves no trace behind
test("toScanSummary leaves the trace empty when every Source ran clean", () => {
	const summary = toScanSummary([
		{
			status: "ok",
			sourceId: "keyed",
			sourceKind: "youtube",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://a")],
			costDollars: 0,
		},
	])
	expect(summary.problemSources).toEqual([])
})

// only the Sources that hit a problem are traced, each with the path it fell back to. the Scan still succeeds
test("toScanSummary records the Source that fell back and the one that failed", () => {
	const summary = toScanSummary([
		{
			status: "ok",
			sourceId: "keyed",
			sourceKind: "youtube",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://a")],
			costDollars: 0,
		},
		{
			status: "ok",
			sourceId: "fell-back",
			sourceKind: "reddit",
			...UNREAD_OUTCOME_FIELDS,
			resources: [],
			costDollars: 0,
			fallbackMode: "reddit-rss",
		},
		{
			status: "failed",
			sourceId: "blocked",
			sourceKind: "reddit",
			...UNREAD_OUTCOME_FIELDS,
			reason: "oauth 403, rss 403",
		},
	])

	// the fallback includes its fallback mode, and the failure includes its reason, and neither fails the Scan
	expect(summary.problemSources).toEqual([
		{ sourceId: "fell-back", status: "fallback", fallbackMode: "reddit-rss" },
		{ sourceId: "blocked", status: "failed", reason: "oauth 403, rss 403" },
	])
	expect(summary.status).toBe("succeeded")
})

// a page that two Sources return is credited to the older Source, which runs first, and a page one Source lists twice
// is read once
test("toScanSummary credits a page two Sources returned to the older one and reads a repeated page once", () => {
	const summary = toScanSummary([
		{
			status: "ok",
			sourceId: "older-reddit",
			sourceKind: "reddit",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://example.com/post")],
			costDollars: 0,
		},
		{
			status: "ok",
			sourceId: "newer-search",
			sourceKind: "search",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://example.com/post"), resource("https://example.com/other")],
			costDollars: 0.03,
		},
		{
			status: "ok",
			sourceId: "repeating-rss",
			sourceKind: "rss",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://example.com/feed-entry"), resource("https://example.com/feed-entry/")],
			costDollars: 0,
		},
	])

	// each Resource names the Source it is credited to, and each Source's found count is its credited Resources
	expect(summary.resources.map(({ url, sourceId }) => [url, sourceId])).toEqual([
		["https://example.com/post", "older-reddit"],
		["https://example.com/other", "newer-search"],
		["https://example.com/feed-entry", "repeating-rss"],
	])
	expect(summary.sourceResults.map(({ sourceId, foundCount }) => [sourceId, foundCount])).toEqual([
		["older-reddit", 1],
		["newer-search", 1],
		["repeating-rss", 1],
	])
})

// the per-Source found counts and costs add up to the Scan's own, so nothing is counted twice or dropped
test("toScanSummary's source results sum to the Scan's found count and cost", () => {
	const summary = toScanSummary([
		{
			status: "ok",
			sourceId: "s1",
			sourceKind: "search",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://a"), resource("https://b"), resource("https://c")],
			costDollars: 0.03,
		},
		{
			status: "ok",
			sourceId: "s2",
			sourceKind: "x",
			...UNREAD_OUTCOME_FIELDS,
			resources: [resource("https://b"), resource("https://d")],
			costDollars: 0.015,
		},
		{ status: "failed", sourceId: "s3", sourceKind: "rss", ...UNREAD_OUTCOME_FIELDS, reason: "feed returned 404" },
		{ status: "skipped", sourceId: "s4", sourceKind: "url", ...UNREAD_OUTCOME_FIELDS },
	])

	// one result per Source, in order, whose found counts and costs sum to the Scan's
	const foundCountSum = summary.sourceResults.reduce((sum, sourceResult) => sum + sourceResult.foundCount, 0)
	const costDollarsSum = summary.sourceResults.reduce((sum, sourceResult) => sum + sourceResult.costDollars, 0)
	expect(summary.sourceResults.map(({ sourceId }) => sourceId)).toEqual(["s1", "s2", "s3", "s4"])
	expect(foundCountSum).toBe(summary.foundCount)
	expect(costDollarsSum).toBeCloseTo(summary.costDollars, 10)
})

// a status names only a real problem. a Source that ran and found nothing is ok, and only a reported mode falls back
test("toScanSummary records each Source's status, detail, cost, and duration", () => {
	const summary = toScanSummary([
		{
			status: "fallback",
			sourceId: "empty",
			sourceKind: "rss",
			label: "example.com",
			durationMs: 310,
			resources: [],
			costDollars: 0,
		},
		{
			status: "ok",
			sourceId: "fell-back",
			sourceKind: "reddit",
			label: "r/typescript",
			durationMs: 1_200,
			resources: [resource("https://reddit.example/post")],
			costDollars: 0,
			fallbackMode: "reddit-rss",
		},
		{
			status: "failed",
			sourceId: "broken",
			sourceKind: "search",
			label: "web search",
			durationMs: 2_400,
			reason: "exa search returned 500",
		},
		{ status: "skipped", sourceId: "unscreened", sourceKind: "url", label: "https://example.com/page", durationMs: 0 },
	])

	// each result has its status and detail, and only a Source that ran keeps its cost
	expect(summary.sourceResults).toEqual([
		{
			sourceId: "empty",
			sourceKind: "rss",
			label: "example.com",
			foundCount: 0,
			keptCount: 0,
			costDollars: 0,
			durationMs: 310,
			status: "ok",
		},
		{
			sourceId: "fell-back",
			sourceKind: "reddit",
			label: "r/typescript",
			foundCount: 1,
			keptCount: 0,
			costDollars: 0,
			durationMs: 1_200,
			status: "fallback",
			fallbackMode: "reddit-rss",
		},
		{
			sourceId: "broken",
			sourceKind: "search",
			label: "web search",
			foundCount: 0,
			keptCount: 0,
			costDollars: 0,
			durationMs: 2_400,
			status: "failed",
			reason: "exa search returned 500",
		},
		{
			sourceId: "unscreened",
			sourceKind: "url",
			label: "https://example.com/page",
			foundCount: 0,
			keptCount: 0,
			costDollars: 0,
			durationMs: 0,
			status: "skipped",
		},
	])
})
