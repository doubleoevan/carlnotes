// the admin console's Inspections section: each kind's 12 UTC weeks, the Inspections and their cost, and the false
// positive and confirmed fixed shares, each by the week its finding was first reported
import { afterEach, expect, test } from "bun:test"
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import {
	loadAdminInspectionWeeks,
	type ToAdminInspectionWeeksOptions,
	toAdminInspectionWeeks,
} from "./adminInspectionWeeks"

// noon UTC on Thursday 2026-12-03, in the week of 2026-11-30
const INSPECTION_REPORT_DATE = new Date("2026-12-03T12:00:00Z")

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// one row of the rows read, of the one inspection kind
function toRow<Row>(fields: Row): Row & { inspectionKind: "performance" } {
	return { inspectionKind: "performance", ...fields }
}

// the rows of two weeks: the week of 2026-11-23 and the week of 2026-11-30
const TWO_WEEK_ROWS: Omit<ToAdminInspectionWeeksOptions, "now"> = {
	// a 21 dollar Inspection in the first week, and in the second one whose Topic was deleted and one that failed at
	// its pin with nothing spent. a deleted Topic's row is read like any other
	inspectionCostRows: [
		toRow({ startedAt: new Date("2026-11-24T09:00:00Z"), cost: "21.000000" }),
		toRow({ startedAt: new Date("2026-12-01T09:00:00Z"), cost: "23.000000" }),
		toRow({ startedAt: new Date("2026-12-02T09:00:00Z"), cost: "0" }),
	],
	// four findings first reported in the first week: a false positive, one restored after its false positive
	// dismissal, one dismissed as won't fix, and one an Inspection confirmed fixed. then one in the second week marked
	// fixed by a member, which no Inspection has confirmed
	reportedFindingRows: [
		toRow({
			firstReportedAt: new Date("2026-11-24T09:30:00Z"),
			status: "dismissed",
			issueDismissalReason: "falsePositive",
		}),
		toRow({ firstReportedAt: new Date("2026-11-24T09:30:00Z"), status: "open", issueDismissalReason: null }),
		toRow({ firstReportedAt: new Date("2026-11-24T09:30:00Z"), status: "dismissed", issueDismissalReason: "wontFix" }),
		toRow({ firstReportedAt: new Date("2026-11-29T23:58:00Z"), status: "fixed", issueDismissalReason: null }),
		toRow({ firstReportedAt: new Date("2026-12-01T10:00:00Z"), status: "fixedUnverified", issueDismissalReason: null }),
	],
}

// the row of a week
function toWeekRow(weekRows: AdminInspectionWeekRow[], weekStart: string): AdminInspectionWeekRow | undefined {
	return weekRows.find((weekRow) => weekRow.weekStart === weekStart)
}

test("each inspection kind has 12 weeks from the current Monday back, with no count, cost, or share in an empty week", () => {
	const weekRows = toAdminInspectionWeeks({
		now: INSPECTION_REPORT_DATE,
		inspectionCostRows: [],
		reportedFindingRows: [],
	})

	// the week of 2026-11-30 back to the week of 2026-09-14
	const weeks = weekRows.filter((row) => row.inspectionKind === "performance").map((row) => row.weekStart)
	expect(weekRows.filter((row) => row.inspectionKind === "upgrades").map((row) => row.weekStart)).toEqual(weeks)
	expect(weekRows.filter((row) => row.inspectionKind === "quality").map((row) => row.weekStart)).toEqual(weeks)
	expect(weeks).toEqual([
		"2026-11-30",
		"2026-11-23",
		"2026-11-16",
		"2026-11-09",
		"2026-11-02",
		"2026-10-26",
		"2026-10-19",
		"2026-10-12",
		"2026-10-05",
		"2026-09-28",
		"2026-09-21",
		"2026-09-14",
	])
	expect(toWeekRow(weekRows, "2026-11-09")).toEqual({
		weekStart: "2026-11-09",
		inspectionKind: "performance",
		inspectionCount: 0,
		costCents: 0,
		falsePositiveShare: null,
		confirmedFixedShare: null,
	})
})

test("two weeks count their Inspections, their cost, and each share by the week its finding was first reported", () => {
	const weekRows = toAdminInspectionWeeks({ now: INSPECTION_REPORT_DATE, ...TWO_WEEK_ROWS })

	// the first week: one Inspection and its cost, and one false positive and one confirmed fix of four findings, the
	// fix first reported at 23:58 on its Sunday
	expect(toWeekRow(weekRows, "2026-11-23")).toEqual({
		weekStart: "2026-11-23",
		inspectionKind: "performance",
		inspectionCount: 1,
		costCents: 2_100,
		falsePositiveShare: 0.25,
		confirmedFixedShare: 0.25,
	})

	// the second week: the deleted Topic's Inspection and the one that failed at its pin, and a finding a member marked
	// fixed, which is no confirmed fix
	expect(toWeekRow(weekRows, "2026-11-30")).toEqual({
		weekStart: "2026-11-30",
		inspectionKind: "performance",
		inspectionCount: 2,
		costCents: 2_300,
		falsePositiveShare: 0,
		confirmedFixedShare: 0,
	})

	// a week with nothing keeps no cost and no share
	expect(toWeekRow(weekRows, "2026-11-16")).toMatchObject({ costCents: 0, confirmedFixedShare: null })

	// every share is from 0 to 1 or none
	for (const weekRow of weekRows) {
		for (const share of [weekRow.falsePositiveShare, weekRow.confirmedFixedShare]) {
			expect(share === null || (share >= 0 && share <= 1)).toBe(true)
		}
	}
})

test("a row before the oldest week shown counts nowhere", () => {
	const weekRows = toAdminInspectionWeeks({
		now: INSPECTION_REPORT_DATE,
		inspectionCostRows: [toRow({ startedAt: new Date("2026-09-13T23:59:00Z"), cost: "5" })],
		reportedFindingRows: [],
	})
	expect(weekRows.every((weekRow) => weekRow.inspectionCount === 0 && weekRow.costCents === 0)).toBe(true)
})

test("the reads count from the oldest week's Monday, read the first reported event, and never join the Topic", async () => {
	// the Inspections read returns one row, and the reported findings read returns one false positive
	const sentQueries = stubConnectionPool(({ text: queryText }) => {
		// return a measured zero for the weekly mean
		if (queryText.includes("jsonb_each(")) {
			return [{ kind: "performance", week: "2026-11-30", name: "filesParsed", mean: 0, samples: 2 }]
		}

		// supply the inspection cost and count
		if (queryText.includes('from "inspections"')) {
			return [["performance", "2026-12-01 09:00:00+00", "23.000000", 1]]
		}

		// include one dismissal in the finding totals
		return queryText.includes('from "inspection_finding_events"')
			? [["performance", "2026-12-01 09:30:00+00", "dismissed", "falsePositive", 1]]
			: []
	})

	// read the section
	const inspectionWeekRows = await loadAdminInspectionWeeks(INSPECTION_REPORT_DATE)

	// the current week counts the Inspection, its cost, and the false positive
	expect(toWeekRow(inspectionWeekRows, "2026-11-30")).toMatchObject({
		inspectionCount: 1,
		costCents: 2_300,
		falsePositiveShare: 1,
	})

	// keep all three reads independent of Topics
	expect(toWeekRow(inspectionWeekRows, "2026-11-30")?.measurements).toEqual([
		{ name: "filesParsed", mean: 0, samples: 2 },
	])
	expect(sentQueries).toHaveLength(3)
	expect(sentQueries[2]?.text).toContain("at time zone 'UTC'")
	expect(sentQueries[2]?.text).toContain("count(*)")
	expect(sentQueries[2]?.text).toContain("jsonb_typeof(observation.value)='number'")
	expect(sentQueries[2]?.values).toContain("peakResidentBytes")
	expect(sentQueries[2]?.values).not.toContain("offset")

	for (const { text } of sentQueries) {
		expect(text).not.toContain('"topics"')
	}

	// the cost read starts at the oldest week's Monday, and a finding is read by its first reported event
	const [inspectionsRead, reportedFindingsRead] = sentQueries
	expect(inspectionsRead?.text).toContain('where "inspections"."started_at" >= $1')
	expect(inspectionsRead?.values).toEqual(["2026-09-14T00:00:00.000Z"])
	expect(reportedFindingsRead?.text).toContain("not exists (select")
	expect(reportedFindingsRead?.values).toContain("reported")
})
