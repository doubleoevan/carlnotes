// the admin console's Inspections section: one row for each inspection kind and UTC week of the latest 12 weeks, with
// the Inspections started, their cost, and two shares. each share counts a finding in the week it was first reported,
// and reads the finding's current status

import type { AdminInspectionContext, AdminInspectionRow, AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import type { InspectionDismissalReason, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import { inspectionReadKeys, inspectionStepDurations } from "@carlnotes/contracts/inspectionMeasurements"
import { inspectionGapLabels, inspectionStages } from "@carlnotes/contracts/inspections"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { toDiscoverableRepositoryFilter, toTopicRoleFilter } from "@carlnotes/db/contentFilters"
import { authorizedRepositoryColumns, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import {
	githubRepositoryGrants,
	inspectionFindingEvents,
	inspectionFindings,
	inspectionRepositories,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns, toTopicViewFilter } from "@carlnotes/db/topicPermissions"
import { and, count, desc, eq, exists, gte, isNull, lt, min, ne, notExists, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { loadAdminPrivateInspectionNames } from "./inspection/inspectionTopicNames"

// how many UTC weeks the section shows, the current week among them
const INSPECTION_WEEK_COUNT = 12

// ignore unknown or malformed values even when reading older workers' data
const inspectionMeasurementKeys = [
	...inspectionStages,
	"email",
	...Object.values(inspectionStepDurations),
	...inspectionReadKeys,
	...inspectionReadKeys.map((inspectionMeasurementKey) => `partial_${inspectionMeasurementKey}`),
	"readAttemptCount",
	"completedReadCount",
	"failedReadCount",
	"totalParseWallMs",
	"maxPeakResidentBytes",
	"outageWaitMs",
	"checkpointFailures",
	"checkpointLag",
	"checkpointPeakLag",
	"checkpointBytes",
	"checkpointMs",
	...["storage", "postgres", "model", "registry", "github", "delivery", "media", "reservation", "context"].map(
		(boundary) => `${boundary}Retries`,
	),
	...Object.keys(inspectionGapLabels).map((reason) => `partial_${reason}`),
]

// an Inspection's start and cost in dollars, which the database returns as text
type InspectionCostRow = { inspectionKind: InspectionKind; startedAt: Date; cost: string; rowCount?: number }

// an Inspection Finding's first reported event and its current status
type ReportedFindingRow = {
	inspectionKind: InspectionKind
	rowCount?: number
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
export async function loadAdminInspectionWeeks(
	inspectionReportDate: Date = new Date(),
): Promise<AdminInspectionWeekRow[]> {
	// Group in UTC before transferring totals to the console.
	const oldestWeekStart = new Date(toWeekStarts(inspectionReportDate).at(-1) ?? toUtcWeekStart(inspectionReportDate))
	const [inspectionCostRows, reportedFindingRows, weeklyMeasurementRows] = await Promise.all([
		loadInspectionCostRows(oldestWeekStart),
		loadReportedFindingRows(oldestWeekStart),
		db.execute<{ kind: string; week: string; name: string; mean: number; samples: number }>(sql`
 select inspection_kind as kind, to_char(date_trunc('week',started_at at time zone 'UTC'),'YYYY-MM-DD') as week,
 observation.key as name,avg(observation.value::double precision) as mean,count(*)::integer as samples
 from ${inspections} cross join lateral jsonb_each(
 coalesce(stage_durations_ms,'{}') || coalesce(source_read_metrics,'{}') || coalesce(recovery_metrics,'{}')
 ) as observation
 where started_at>=${oldestWeekStart.toISOString()}::timestamptz and observation.key in (${sql.join(
		inspectionMeasurementKeys.map((inspectionMeasurementKey) => sql`${inspectionMeasurementKey}`),
		sql`,`,
 )})
 and jsonb_typeof(observation.value)='number' and observation.value between '0'::jsonb and '9007199254740991'::jsonb
 group by 1,2,3 order by 3`),
	])
	// aggregate before joining any costs or findings
	return toAdminInspectionWeeks({ now: inspectionReportDate, inspectionCostRows, reportedFindingRows }).map(
		(inspectionWeekRow) => ({
			...inspectionWeekRow,
			measurements: weeklyMeasurementRows.rows
				.filter(
					(measurementRow) =>
						measurementRow.kind === inspectionWeekRow.inspectionKind &&
						measurementRow.week === inspectionWeekRow.weekStart,
				)
				.map(({ name: measurementName, mean: measurementMean, samples: measurementSampleCount }) => ({
					name: measurementName,
					mean: measurementMean,
					samples: measurementSampleCount,
				})),
		}),
	)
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
	for (const { inspectionKind, startedAt, cost, rowCount = 1 } of inspectionCostRows) {
		const tally = toWeekTally({ tallies, inspectionKind, countedAt: startedAt })
		if (tally) {
			tally.inspectionCount += rowCount
			tally.costDollars += Number(cost)
		}
	}
}

// the findings first reported each week, those now dismissed as a false positive, and those an Inspection now has as
// fixed
function countFindings(tallies: InspectionWeekTallies, { reportedFindingRows }: CountedRows): void {
	// each finding in the week it was first reported, and the part of it each share counts
	for (const { inspectionKind, firstReportedAt, status, issueDismissalReason, rowCount = 1 } of reportedFindingRows) {
		const tally = toWeekTally({ tallies, inspectionKind, countedAt: firstReportedAt })
		if (tally) {
			// the finding, a false positive, and a confirmed fix
			tally.reportedFindingCount += rowCount
			tally.falsePositiveCount += status === "dismissed" && issueDismissalReason === "falsePositive" ? rowCount : 0
			tally.confirmedFixedCount += status === "fixed" ? rowCount : 0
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

/** Check Topic access before decoding the selected inspection's repository details. */
export async function loadAdminInspectionContext(
	adminId: string,
	inspectionId: string,
): Promise<AdminInspectionContext | null> {
	// Detached spend rows and revoked installations have no readable repository context.
	const [topic] = await db
		.select({ ...gatedTopicColumns, inspectionKind: topics.inspectionKind })
		.from(inspections)
		.innerJoin(topics, eq(topics.id, inspections.topicId))
		.where(eq(inspections.id, inspectionId))
	if (!topic?.inspectionKind || !(await isAllowed(adminId, "topic:view", topic))) {
		return null
	}

	// Read the paths pinned at inspection time. The owner's current selection may have changed.
	const [context] = await db
		.select({
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			modulePaths: pinnedModulePaths,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.topicId, topic.id),
				// Recheck permission in the query that decrypts the pinned paths, including after a visibility change.
				or(
					and(
						eq(inspections.repositoryVisibility, "public"),
						eq(inspectionRepositories.repositoryVisibility, "public"),
						toTopicViewFilter(adminId),
						toDiscoverableRepositoryFilter(),
					),
					and(
						ne(topics.visibility, "public"),
						toTopicRoleFilter(adminId),
						exists(
							db
								.select({ id: githubRepositoryGrants.id })
								.from(githubRepositoryGrants)
								.where(
									and(
										eq(githubRepositoryGrants.id, inspectionRepositories.githubGrantId),
										eq(githubRepositoryGrants.ownerId, inspectionRepositories.ownerId),
										eq(githubRepositoryGrants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
										isNull(githubRepositoryGrants.revokedAt),
									),
								),
						),
					),
				),
				sql`${inspectionRepositories.pauseReason} is distinct from 'unavailable'`,
			),
		)
	return context ?? null
}

/** List every start in the UTC week, even if it never made a model call. */
export async function loadAdminInspections(
	adminId: string,
	week: string,
	kind: InspectionKind,
): Promise<AdminInspectionRow[]> {
	// Limit the name on the join so a hidden, revoked or deleted Topic still contributes its spend.
	const start = new Date(week)
	const end = new Date(start.getTime() + 7 * DAY_MS)
	const rows = await db
		.select({
			id: inspections.id,
			topicName: topics.name,
			startedAt: inspections.startedAt,
			trigger: inspections.trigger,
			readMode: inspections.readMode,
			status: inspections.status,
			failureReason: inspections.failureReason,
			cost: inspections.cost,
			topicId: inspections.topicId,
		})
		.from(inspections)
		.leftJoin(
			topics,
			and(
				eq(topics.id, inspections.topicId),
				eq(inspections.repositoryVisibility, "public"),
				toTopicViewFilter(adminId),
				toDiscoverableRepositoryFilter(),
			),
		)
		.where(and(eq(inspections.inspectionKind, kind), gte(inspections.startedAt, start), lt(inspections.startedAt, end)))
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
	// Use one authorized lookup for the week's remaining Topics. Never return the raw Topic IDs.
	const unnamedTopicIds = new Set(rows.flatMap((row) => (!row.topicName && row.topicId ? [row.topicId] : [])))
	const names = await loadAdminPrivateInspectionNames(adminId, [...unnamedTopicIds])
	return rows.map(({ cost, startedAt, failureReason, status, topicId, ...row }) => ({
		...row,
		topicName: row.topicName ?? (topicId && names.get(topicId)) ?? null,
		startedAt: startedAt.toISOString(),
		status: failureReason === "stopped" ? "stopped" : status,
		costCents: toCentsFromDollars(Number(cost)),
	}))
}

// every Inspection started in the weeks shown, whatever its status
function loadInspectionCostRows(oldestWeekStart: Date): Promise<InspectionCostRow[]> {
	// A team can have many inspections in a week.
	const week = sql<Date>`date_trunc('week',${inspections.startedAt},'UTC')`.mapWith(inspections.startedAt)
	return db
		.select({
			inspectionKind: inspections.inspectionKind,
			startedAt: week,
			cost: sql<string>`sum(${inspections.cost})`,
			rowCount: count(),
		})
		.from(inspections)
		.where(gte(inspections.startedAt, oldestWeekStart))
		.groupBy(inspections.inspectionKind, week)
}

function loadReportedFindingRows(oldestWeekStart: Date): Promise<ReportedFindingRow[]> {
	// Group only recent events. An older report excludes the finding even if it was reported again.
	const previous = alias(inspectionFindingEvents, "previous_report")
	const recent = db
		.select({
			findingId: inspectionFindingEvents.inspectionFindingId,
			firstReportedAt: min(inspectionFindingEvents.createdAt).as("first_reported_at"),
		})
		.from(inspectionFindingEvents)
		.where(
			and(
				eq(inspectionFindingEvents.kind, "reported"),
				gte(inspectionFindingEvents.createdAt, oldestWeekStart),
				notExists(
					db
						.select({ id: previous.id })
						.from(previous)
						.where(
							and(
								eq(previous.inspectionFindingId, inspectionFindingEvents.inspectionFindingId),
								eq(previous.kind, "reported"),
								lt(previous.createdAt, oldestWeekStart),
							),
						),
				),
			),
		)
		.groupBy(inspectionFindingEvents.inspectionFindingId)
		.as("recent_reports")

	// Keep a finding in the week of its first report while reading its current status.
	const week = sql<Date>`date_trunc('week',${recent.firstReportedAt},'UTC')`.mapWith(inspectionFindingEvents.createdAt)
	return db
		.select({
			inspectionKind: inspections.inspectionKind,
			firstReportedAt: week,
			status: inspectionFindings.status,
			issueDismissalReason: inspectionFindings.issueDismissalReason,
			rowCount: count(),
		})
		.from(recent)
		.innerJoin(inspectionFindings, eq(inspectionFindings.id, recent.findingId))
		.innerJoin(inspections, eq(inspections.id, inspectionFindings.firstInspectionId))
		.groupBy(inspections.inspectionKind, week, inspectionFindings.status, inspectionFindings.issueDismissalReason)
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
