import { expect, test } from "bun:test"
import { chargeLimitExempt, newBudget } from "@carlnotes/models/scanBudget"
import type { IngestStageResult } from "./runTopicScanActivities"
import { mergeXRead } from "./scanXRetries"

const read = {
	sourceId: "x",
	sourceKind: "x",
	durationMs: 20,
	foundCount: 0,
	keptCount: 0,
	costDollars: 0,
	label: "@author",
}

// Keep the X Source first and include a link supplied by shared comments.
function pendingRead(): IngestStageResult {
	return {
		budget: newBudget(),
		foundCount: 1,
		status: "succeeded",
		sourceResults: [
			{ ...read, status: "skipped" },
			{ ...read, sourceId: "feed", sourceKind: "rss", status: "ok", foundCount: 1 },
		],
		sourceOutcomes: [
			{ sourceKind: "x", status: "skipped" },
			{ sourceKind: "rss", status: "ok" },
		],
		problemSources: [{ sourceId: "x", status: "skipped" }],
		resources: [
			{ sourceId: "feed", url: "shared", isFromCustomSource: true },
			{ sourceId: "comments", url: "comment", isFromPersonalSources: true },
		],
	}
}

test("the earlier X Source takes credit without counting shared comment links twice", () => {
	// Include a second link and the cost paid on the single retry.
	const ingest = pendingRead()
	const budget = newBudget()
	chargeLimitExempt(budget, "ingestion", 0.01)
	mergeXRead(ingest, "x", {
		budget,
		foundCount: 2,
		status: "succeeded",
		sourceResults: [{ ...read, status: "ok", foundCount: 2, costDollars: 0.01 }],
		sourceOutcomes: [{ sourceKind: "x", status: "ok" }],
		problemSources: [],
		resources: [
			{ sourceId: "x", url: "shared" },
			{ sourceId: "x", url: "second" },
		],
	})
	// Preserve the Source order, cost, flags and the extra comment link.
	expect(ingest.foundCount).toBe(2)
	expect(ingest.sourceResults?.map((row) => row.foundCount)).toEqual([2, 0])
	expect(ingest.resources.map((row) => row.sourceId)).toEqual(["x", "x", "comments"])
	expect(ingest.resources[0]?.isFromCustomSource).toBe(true)
	expect(ingest.budget.limitExemptDollars).toBe(0.01)
	expect(ingest.problemSources).toEqual([])
})

test("a lost X retry fails just that Source", () => {
	// Keep the successful feed in the Scan.
	const ingest = pendingRead()
	mergeXRead(ingest, "x")
	expect(ingest.sourceResults?.map((row) => row.status)).toEqual(["failed", "ok"])
	expect(ingest.status).toBe("succeeded")
})
