// topic scan rows tests: the newest page of a topic whose history is empty reads the stopped scans instead
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { startTopicScanRowsRead, toTopicScanFields } from "./topicScanRows"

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
		isNewestScans: true,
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
		isNewestScans: true,
		canViewOwnerDetails: false,
	} as Parameters<typeof toTopicScanFields>[0])
	expect(fields.scansPage).toEqual({ page: 0, totalCount: 51 })
	expect(fields.lastSucceededTopicScan?.id).toBe("older")
})
