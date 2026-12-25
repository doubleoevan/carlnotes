// a topic's scans this month: the totals over all of them, the newest ones that its activity row holds, and one page of
// them in the order the scans table asks for

import { ACTIVITY_TABLE_PAGE_SIZE, type ActivityScan } from "@carlnotes/contracts/activity"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { toScanCostWithPodcastEpisode } from "@carlnotes/db/topicMonthCosts"
import { and, count, desc, gte, inArray, lte, type SQL, sql } from "drizzle-orm"
import { toPageWindow, toSortOrder } from "./tableSorts"
import { startOfUtcMonth } from "./topic/quotas"

// the scan columns that a topic's scans table shows
const MONTH_SCAN_COLUMNS = {
	id: scans.id,
	topicId: scans.topicId,
	// the scan outcome and its recorded failure reason for the recap popover
	status: scans.status,
	error: scans.error,
	startedAt: scans.startedAt,
	finishedAt: scans.finishedAt,
	// set if the user stopped the scan, which the recap line reads
	stoppedAt: scans.stoppedAt,
	// what the scan found and kept, and what it cost with the podcast episode and the film it led to
	foundCount: scans.foundCount,
	keptCount: scans.keptCount,
	costDollars: toScanCostWithPodcastEpisode().as("cost_dollars"),
}

// one of a topic's scans as the queries read it
export type MonthScanRow = {
	id: string
	topicId: string | null
	status: ActivityScan["status"]
	error: string | null
	startedAt: Date
	finishedAt: Date | null
	stoppedAt: Date | null
	foundCount: number
	keptCount: number
	costDollars: string
}

// a topic's scans this month, counted and summed
export type MonthScanTotals = { scanCount: number; foundCount: number; keptCount: number }

/**
 * Loads the month's scan totals of each topic that has a scan this month, keyed by topic id.
 */
export async function loadMonthScanTotals(topicIds: string[]): Promise<Map<string, MonthScanTotals>> {
	const monthScanTotalsRows = await db
		.select({
			topicId: scans.topicId,
			scanCount: count(),
			foundCount: sql<number>`sum(${scans.foundCount})`.mapWith(Number),
			keptCount: sql<number>`sum(${scans.keptCount})`.mapWith(Number),
		})
		.from(scans)
		.where(toMonthScansFilter(topicIds))
		.groupBy(scans.topicId)
	return new Map(monthScanTotalsRows.flatMap(({ topicId, ...totals }) => (topicId ? [[topicId, totals] as const] : [])))
}

/**
 * Loads the newest scans of each topic this month, newest first, up to the rows a topic's activity row holds.
 */
export async function loadNewestMonthScans(topicIds: string[]): Promise<MonthScanRow[]> {
	// each topic's scans numbered from its newest
	const rankedScans = db
		.select({
			...MONTH_SCAN_COLUMNS,
			scanRank: sql<number>`row_number() over (partition by ${scans.topicId} order by ${scans.startedAt} desc)`.as(
				"scan_rank",
			),
		})
		.from(scans)
		.where(toMonthScansFilter(topicIds))
		.as("ranked_scans")

	// the rows of each topic's first page
	const { scanRank, ...scanColumns } = rankedScans._.selectedFields
	return db
		.select(scanColumns)
		.from(rankedScans)
		.where(lte(scanRank, ACTIVITY_TABLE_PAGE_SIZE))
		.orderBy(desc(rankedScans.startedAt))
}

/**
 * Loads one page of a topic's scans this month, in the order the table asks for or newest first.
 */
export async function loadMonthScansPage(topicId: string, table: TableQuery): Promise<ActivityScan[]> {
	const { pageSize, offset } = toPageWindow({ ...table, pageSize: table.pageSize ?? ACTIVITY_TABLE_PAGE_SIZE })
	const monthScanRows = await db
		.select(MONTH_SCAN_COLUMNS)
		.from(scans)
		.where(toMonthScansFilter([topicId]))
		// the table's own order, then the newest first
		.orderBy(...toScanOrder(table), desc(scans.startedAt), scans.id)
		.limit(pageSize)
		.offset(offset)
	return monthScanRows.map(toActivityScan)
}

/**
 * Shapes one scan as a topic's scans table reads it, with its dates as iso strings and its cost in cents.
 */
export function toActivityScan(scan: Omit<MonthScanRow, "topicId">): ActivityScan {
	return {
		id: scan.id,
		status: scan.status,
		error: scan.error,
		startedAt: scan.startedAt.toISOString(),
		finishedAt: scan.finishedAt?.toISOString() ?? null,
		stoppedAt: scan.stoppedAt?.toISOString() ?? null,
		foundCount: scan.foundCount,
		keptCount: scan.keptCount,
		costCents: toCents(scan.costDollars),
	}
}

/**
 * Returns the cents of a dollars string, the format that a cost is stored in. A null or malformed value reads as zero.
 */
export function toCents(costDollars: string | null): number {
	const dollarAmount = Number(costDollars)
	return Number.isFinite(dollarAmount) ? toCentsFromDollars(dollarAmount) : 0
}

// the topics' scans that started this month
function toMonthScansFilter(topicIds: string[]): SQL | undefined {
	return and(inArray(scans.topicId, topicIds), gte(scans.startedAt, startOfUtcMonth(new Date())))
}

// the order a column's sort asks for, or none for a column the table does not sort by. a scan that has not finished
// has no duration, and sorts last either way
function toScanOrder(table: TableQuery): SQL[] {
	return toSortOrder(table, {
		date: sql`${scans.startedAt}`,
		read: sql`${scans.foundCount}`,
		kept: sql`${scans.keptCount}`,
		time: sql`${scans.finishedAt} - ${scans.startedAt}`,
		cost: toScanCostWithPodcastEpisode(),
	})
}
