// the admin console's Inspections section: one row for each inspection kind and UTC week of the latest 12 weeks, with
// the Inspections started, their cost, and two shares. each share counts a finding in the week it was first reported,
// and reads the finding's current status

import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import type { InspectionDismissalReason, InspectionFindingStatus } from "@carlnotes/contracts/inspections"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { inspectionFindingEvents, inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { eq, gte, min } from "drizzle-orm"

// how many UTC weeks the section shows, the current week among them
const INSPECTION_WEEK_COUNT = 12

// an Inspection's start and cost in dollars, which the database returns as text
type InspectionCostRow = { inspectionKind: InspectionKind; startedAt: Date; cost: string }

// an Inspection Finding's first reported event and its current status
type ReportedFindingRow = {
	inspectionKind: InspectionKind
	firstReportedAt: Date | null
	status: InspectionFindingStatus
	issueDismissalReason: InspectionDismissalReason | null
}

// the rows the section counts, and the moment that picks its weeks
export type ToAdminInspectionWeeksOptions = {
	now: Date
	inspectionCostRows: InspectionCostRow[]
	reportedFindingRows: ReportedFindingRow[]
}

// what one kind's week has counted so far
type InspectionWeekTally = {
	weekStart: string
	inspectionKind: InspectionKind
	inspectionCount: number
	costDollars: number
	// the findings behind both shares, and the part of them each share counts
	reportedFindingCount: number
	falsePositiveCount: number
	confirmedFixedCount: number
}

// each kind's week's tally, keyed by the kind and the week, and the rows counted into them
type InspectionWeekTallies = Map<string, InspectionWeekTally>
type CountedRows = Omit<ToAdminInspectionWeeksOptions, "now">

// the tallies, and the kind and time of the row to count
type ToWeekTallyOptions = { tallies: InspectionWeekTallies; inspectionKind: InspectionKind; countedAt: Date | null }

/**
 * Returns the Inspections section's rows for the latest 12 UTC weeks, newest first. A deleted Topic's Inspections
 * still count, because no read joins the Topic.
 */
export async function loadAdminInspectionWeeks(now: Date = new Date()): Promise<AdminInspectionWeekRow[]> {
	// ponytail: the reads return a row for each Inspection and finding of the 12 weeks, and the finding read groups every
	// reported event. group by week in sql once these tables reach the hundred thousands
	const oldestWeekStart = new Date(toWeekStarts(now).at(-1) ?? toUtcWeekStart(now))
	const [inspectionCostRows, reportedFindingRows] = await Promise.all([
		loadInspectionCostRows(oldestWeekStart),
		loadReportedFindingRows(oldestWeekStart),
	])
	return toAdminInspectionWeeks({ now, inspectionCostRows, reportedFindingRows })
}

/**
 * Returns one row for each inspection kind and UTC week of the latest 12 weeks, newest first, from the rows read. A
 * share is null for a week with no finding to count.
 */
export function toAdminInspectionWeeks({
	now,
	...countedRows
}: ToAdminInspectionWeeksOptions): AdminInspectionWeekRow[] {
	// an empty tally for each week and kind, newest week first
	const tallies = toEmptyTallies(now)

	// every cost and finding, counted in the week it falls in
	countCosts(tallies, countedRows)
	countFindings(tallies, countedRows)
	return [...tallies.values()].map(toAdminInspectionWeekRow)
}

// an empty tally for each week and kind, newest week first
function toEmptyTallies(now: Date): InspectionWeekTallies {
	const tallies: InspectionWeekTallies = new Map()

	// each kind within each week, so the rows come out week by week
	for (const weekStart of toWeekStarts(now)) {
		for (const inspectionKind of inspectionKinds) {
			tallies.set(toTallyKey(inspectionKind, weekStart), { ...EMPTY_TALLY_COUNTS, weekStart, inspectionKind })
		}
	}
	return tallies
}

// the Inspections started each week with their cost
function countCosts(tallies: InspectionWeekTallies, { inspectionCostRows }: CountedRows): void {
	// each Inspection in the week it started
	for (const { inspectionKind, startedAt, cost } of inspectionCostRows) {
		const tally = toWeekTally({ tallies, inspectionKind, countedAt: startedAt })
		if (tally) {
			tally.inspectionCount += 1
			tally.costDollars += Number(cost)
		}
	}
}

// the findings first reported each week, those now dismissed as a false positive, and those an Inspection now has as
// fixed
function countFindings(tallies: InspectionWeekTallies, { reportedFindingRows }: CountedRows): void {
	// each finding in the week it was first reported, and the part of it each share counts
	for (const { inspectionKind, firstReportedAt, status, issueDismissalReason } of reportedFindingRows) {
		const tally = toWeekTally({ tallies, inspectionKind, countedAt: firstReportedAt })
		if (tally) {
			// the finding, a false positive, and a confirmed fix
			tally.reportedFindingCount += 1
			tally.falsePositiveCount += status === "dismissed" && issueDismissalReason === "falsePositive" ? 1 : 0
			tally.confirmedFixedCount += status === "fixed" ? 1 : 0
		}
	}
}

// the tally of the kind's week that a time falls in, or none for a time outside the weeks shown
function toWeekTally({ tallies, inspectionKind, countedAt }: ToWeekTallyOptions): InspectionWeekTally | undefined {
	return countedAt ? tallies.get(toTallyKey(inspectionKind, toUtcWeekStart(countedAt))) : undefined
}

// a tally's counts before any row is counted
const EMPTY_TALLY_COUNTS = {
	inspectionCount: 0,
	costDollars: 0,
	reportedFindingCount: 0,
	falsePositiveCount: 0,
	confirmedFixedCount: 0,
}

// every Inspection started in the weeks shown, whatever its status
function loadInspectionCostRows(oldestWeekStart: Date): Promise<InspectionCostRow[]> {
	return db
		.select({ inspectionKind: inspections.inspectionKind, startedAt: inspections.startedAt, cost: inspections.cost })
		.from(inspections)
		.where(gte(inspections.startedAt, oldestWeekStart))
}

// each Inspection Finding first reported in the weeks shown, by its first reported event, with its current status
function loadReportedFindingRows(oldestWeekStart: Date): Promise<ReportedFindingRow[]> {
	const firstReportedAt = min(inspectionFindingEvents.createdAt)

	// the reported events grouped by their finding, with the kind of the Inspection that first reported it
	return db
		.select({
			inspectionKind: inspections.inspectionKind,
			firstReportedAt,
			status: inspectionFindings.status,
			issueDismissalReason: inspectionFindings.issueDismissalReason,
		})
		.from(inspectionFindingEvents)
		.innerJoin(inspectionFindings, eq(inspectionFindings.id, inspectionFindingEvents.inspectionFindingId))
		.innerJoin(inspections, eq(inspections.id, inspectionFindings.firstInspectionId))
		.where(eq(inspectionFindingEvents.kind, "reported"))
		.groupBy(inspectionFindings.id, inspections.inspectionKind)
		.having(gte(firstReportedAt, oldestWeekStart))
}

// the ISO dates of the Mondays that start the weeks shown, the current week first
function toWeekStarts(now: Date): string[] {
	const currentWeekStartMs = Date.parse(toUtcWeekStart(now))
	return Array.from({ length: INSPECTION_WEEK_COUNT }, (_, i) =>
		toUtcDay(new Date(currentWeekStartMs - i * 7 * DAY_MS)),
	)
}

// the ISO date of the Monday that starts a moment's UTC week. getUTCDay is 0 on a Sunday
function toUtcWeekStart(moment: Date): string {
	const daysSinceMonday = (moment.getUTCDay() + 6) % 7
	return toUtcDay(new Date(moment.getTime() - daysSinceMonday * DAY_MS))
}

// the key of one kind's week
function toTallyKey(inspectionKind: InspectionKind, weekStart: string): string {
	return `${inspectionKind}/${weekStart}`
}

// a tally as the section's row, its cost summed in dollars before the one rounding to cents
function toAdminInspectionWeekRow(tally: InspectionWeekTally): AdminInspectionWeekRow {
	return {
		weekStart: tally.weekStart,
		inspectionKind: tally.inspectionKind,
		inspectionCount: tally.inspectionCount,
		costCents: toCentsFromDollars(tally.costDollars),
		falsePositiveShare: toShare(tally.falsePositiveCount, tally.reportedFindingCount),
		confirmedFixedShare: toShare(tally.confirmedFixedCount, tally.reportedFindingCount),
	}
}

// a part of a whole from 0 to 1, or null with nothing to count
function toShare(partCount: number, wholeCount: number): number | null {
	return wholeCount === 0 ? null : partCount / wholeCount
}
