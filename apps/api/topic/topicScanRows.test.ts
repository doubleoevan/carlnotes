// topic scan rows tests: the newest page of a topic whose history is empty reads the stopped scans instead, and a
// reader who may not see the owner's details reads no cost
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toScanHistory } from "./helpers"
import { startTopicScanRowsRead, type TopicScanRowWithGroups, toTopicScanFields } from "./topicScanRows"

// put the connection pool's own query back after each test
afterEach(() => {
	restoreConnectionPool()
})

// a topic whose every scan was stopped still reads the month's cost from its newest stopped scan's row
test("the newest page of an empty history reads only the newest stopped scan instead", async () => {
	const sentQueries = stubConnectionPool(() => [])
	const { scanRowsRead } = startTopicScanRowsRead({
		topic: { id: "topic-1", visibility: "public" },
		userId: "owner-1",
		isHeadRead: false,
	})
	expect(await scanRowsRead).toEqual([])

	// the page's read, then one row for the metadata
	const scanReads = sentQueries.filter(({ text }) => text.startsWith("select") && text.includes('from "scans"'))
	expect(scanReads.map(({ text }) => / limit \$\d+/.test(text))).toEqual([true, true])
	expect(scanReads[1]?.values.at(-1)).toBe(1)
})

test("a success just outside the first fifty supplies metadata without hiding page two", () => {
	// Only the first fifty rows go to the table. The success is a separate lookup for its heading.
	const scanRows = Array.from({ length: 50 }, () => ({ scanCount: 51 }))
	const scanHistory = [
		...scanRows.map(() => ({ status: "failed" })),
		{ id: "older", status: "succeeded", startedAt: "2026-01-01T00:00:00Z", finishedAt: null },
	]
	const fields = toTopicScanFields({
		scanRows,
		scanHistory,
		canViewOwnerDetails: false,
	} as Parameters<typeof toTopicScanFields>[0])
	expect(fields.scansPage).toEqual({ page: 0, totalCount: 51 })
	expect(fields.lastSucceededTopicScan?.id).toBe("older")
})

// a succeeded scan that cost a quarter, in a month whose scans cost a dollar and a half
const SCAN_ROW_WITH_COST = {
	id: "scan-1",
	status: "succeeded",
	startedAt: new Date("2026-12-01T12:00:00.000Z"),
	finishedAt: new Date("2026-12-01T12:01:00.000Z"),
	stoppedAt: null,
	error: null,
	foundCount: 3,
	keptCount: 2,
	filteredCount: 1,
	cost: "0.25",
	topicMemoryGroups: null,
	shownFindingCount: null,
	newestShownFindingAt: null,
	lastScanSummary: null,
	headScanSummary: null,
	monthCost: 1.5,
	scanCount: 1,
} as TopicScanRowWithGroups

// the cost of every scan row and the month's sum, as a reader who may or may not see the owner's details reads them
function toScanCosts(canViewOwnerDetails: boolean): unknown {
	const scanHistory = toScanHistory([SCAN_ROW_WITH_COST], canViewOwnerDetails)
	const fields = toTopicScanFields({ scanRows: [SCAN_ROW_WITH_COST], scanHistory, canViewOwnerDetails })
	return {
		scanCosts: scanHistory.map(({ costDollars }) => costDollars),
		lastScanCost: fields.lastSucceededTopicScan?.costDollars,
		monthCost: fields.monthCostDollars,
	}
}

test("a reader who neither owns the topic nor is an admin reads no scan's cost and no month's sum", () => {
	expect(toScanCosts(false)).toEqual({ scanCosts: [null], lastScanCost: null, monthCost: null })
	expect(toScanCosts(true)).toEqual({ scanCosts: [0.25], lastScanCost: 0.25, monthCost: 1.5 })
})
