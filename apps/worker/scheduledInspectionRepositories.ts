// the Inspection Repositories that the sweep's scheduled Inspections read: the ones not paused whose owner is not
// closing and whose next check has come, a page of Topics at a time, and the due ones among them, by a push's quiet
// period or the Topic's schedule, with their Inspections

import { isAdminRole } from "@carlnotes/contracts/enums"
import { isInspectionPushDue, toInspectionPushDueAt } from "@carlnotes/contracts/inspectionPush"
import {
	hasReachedMonthlyInspectionLimit,
	type InspectionSchedule,
	type ScheduledInspectionHistoryRow,
	toNextScheduledInspectionAt,
} from "@carlnotes/contracts/inspectionSchedule"
import { inspectionOwnerFrequency } from "@carlnotes/contracts/plans"
import type { ScheduledSlotChange } from "@carlnotes/contracts/scanSchedule"
import { DAY_MS, MINUTE_MS, toInstantFromLocalTime, toLocalDateTime, UTC_TIME_ZONE } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { toOpenAccountFilter } from "@carlnotes/db/accountClosing"
import { authorizedRepositoryColumns, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { loadScheduleChanges } from "@carlnotes/db/scheduleChanges"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, desc, eq, isNull, lte, notInArray, or, type SQL, sql } from "drizzle-orm"

// how many Inspection Repositories one page of the sweep's read holds, which limits the Topics a history read names
const SCHEDULED_INSPECTION_PAGE_SIZE = 500

// how many due Topics one sweep inspects. the rest stay due for the next sweep
const SWEEP_INSPECTION_LIMIT = 50

// how many of a Topic's newest Inspections of one trigger and status the schedule reads
const NEWEST_INSPECTIONS_PER_READ = 2

// the Inspection Repository's columns the schedule reads
type ScheduledInspectionRepositoryColumns = Pick<
	typeof inspectionRepositories.$inferSelect,
	| "topicId"
	| "ownerId"
	| "inspectionKind"
	| "githubRepositoryId"
	// the module paths and the commit the last read saw
	| "modulePaths"
	| "inspectedCommitSha"
	| "commitCheckedAt"
	| "githubGrantId"
	| "firstPushAt"
	| "latestPushAt"
	| "lastPushInspectionAt"
>

// an Inspection Repository the schedule reads, its Topic's schedule, and its Inspections newest first
export type ScheduledInspectionRepository = ScheduledInspectionRepositoryColumns &
	InspectionSchedule & {
		scheduleResumedAt?: Date | null
		isPush: boolean
		hasReadBaseline: boolean
		storedNextInspectionCheckAt: string | null
		inspectionHistory: (ScheduledInspectionHistoryRow & {
			modulePaths: string[] | null
			readReasons: string[] | null
		})[]
	}

// an Inspection Repository as one page of the read returns it, with its owner's plan and role, before its Inspections
// are read
type InspectionRepositoryPageRow = ScheduledInspectionRepositoryColumns &
	InspectionSchedule &
	Pick<typeof users.$inferSelect, "plan"> & { ownerRole: string } & {
		hasReadBaseline: boolean
		storedNextInspectionCheckAt: string | null
	}

// read the Inspection Repositories that are not paused and whose scheduled Inspection is due, with their Inspections,
// the longest waiting first and up to one sweep's limit. only the rows whose next check has come are read, a page at a
// time, and each one that is not due yet stores the time of its next check
export async function loadScheduledInspectionRepositories(now: Date): Promise<ScheduledInspectionRepository[]> {
	const dueInspectionRepositories: ScheduledInspectionRepository[] = []
	while (true) {
		// one page of Inspection Repositories, and the due ones among them
		const inspectionRepositoryRows = await loadInspectionRepositoryPage(
			now,
			dueInspectionRepositories.map(({ topicId }) => topicId),
		)
		dueInspectionRepositories.push(...(await toDueInspectionRepositories(inspectionRepositoryRows, now)))

		// stop at the sweep's limit, or after a short page, which is the last one
		const isLimitReached = dueInspectionRepositories.length >= SWEEP_INSPECTION_LIMIT
		if (isLimitReached || inspectionRepositoryRows.length < SCHEDULED_INSPECTION_PAGE_SIZE) {
			break
		}
	}

	// move the due Topics to the back of the order, so a Topic that stays due never blocks the others
	const scheduledInspectionRepositories = dueInspectionRepositories.slice(0, SWEEP_INSPECTION_LIMIT)
	await writeNextInspectionChecks(
		scheduledInspectionRepositories.map(({ topicId, storedNextInspectionCheckAt }) => ({
			topicId,
			storedNextInspectionCheckAt,
			nextInspectionCheckAt: now,
		})),
	)
	return scheduledInspectionRepositories
}

// a Topic, the next check that its row stored as the sweep read the row, and the next check to store
type NextInspectionCheck = { topicId: string; storedNextInspectionCheckAt: string | null; nextInspectionCheckAt: Date }

/**
 * Writes when the sweep next checks each Topic's Inspection Repository. A row whose next check changed after the sweep
 * read the row, as a push does, keeps that change.
 */
export async function writeNextInspectionChecks(nextInspectionChecks: NextInspectionCheck[]): Promise<void> {
	if (nextInspectionChecks.length === 0) {
		return
	}
	const nextInspectionCheckRows = nextInspectionChecks.map(
		({ topicId, storedNextInspectionCheckAt, nextInspectionCheckAt }) =>
			sql`(${topicId}::text, ${storedNextInspectionCheckAt}::timestamptz, ${nextInspectionCheckAt.toISOString()}::timestamptz)`,
	)
	await db
		.update(inspectionRepositories)
		.set({ nextInspectionCheckAt: sql`next_checks.next_check_at` })
		.from(
			sql`(values ${sql.join(nextInspectionCheckRows, sql`, `)}) as next_checks(topic_id, stored_next_check_at, next_check_at)`,
		)
		.where(
			and(
				sql`${inspectionRepositories.topicId} = next_checks.topic_id`,
				sql`${inspectionRepositories.nextInspectionCheckAt} is not distinct from next_checks.stored_next_check_at`,
			),
		)
}

// the Inspection Repositories the sweep has not checked yet, or whose next check has come
function toInspectionCheckDueFilter(now: Date): SQL | undefined {
	return or(
		isNull(inspectionRepositories.nextInspectionCheckAt),
		lte(inspectionRepositories.nextInspectionCheckAt, now),
	)
}

// one page of the Inspection Repositories to check that are not paused, whose Topic's schedule is not paused, and whose
// owner is not closing, the longest waiting first and without the due ones already found, with their scheduled time,
// weekday, week of the month, and time zone
function loadInspectionRepositoryPage(now: Date, dueTopicIds: string[]): Promise<InspectionRepositoryPageRow[]> {
	return db
		.select({
			topicId: inspectionRepositories.topicId,
			ownerId: inspectionRepositories.ownerId,
			inspectionKind: inspectionRepositories.inspectionKind,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			modulePaths: authorizedRepositoryColumns.modulePaths,
			inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
			commitCheckedAt: inspectionRepositories.commitCheckedAt,
			scheduledTime: topics.scheduledTime,
			scheduledDayOfWeek: topics.scheduledDayOfWeek,
			scheduledWeekOfMonth: inspectionRepositories.scheduledWeekOfMonth,
			scheduledTimeZone: topics.scheduledTimeZone,
			plan: users.plan,
			ownerRole: users.role,
			githubGrantId: inspectionRepositories.githubGrantId,
			firstPushAt: inspectionRepositories.firstPushAt,
			latestPushAt: inspectionRepositories.latestPushAt,
			lastPushInspectionAt: inspectionRepositories.lastPushInspectionAt,
			scheduledFrequency: inspectionRepositories.scheduledFrequency,
			hasReadBaseline: sql<boolean>`${inspectionRepositories.readBaseline} is not null`,
			// as text, because a Date drops the microseconds that a later comparison needs
			storedNextInspectionCheckAt: sql<string | null>`${inspectionRepositories.nextInspectionCheckAt}::text`,
			scheduleResumedAt: inspectionRepositories.scheduleResumedAt,
		})
		.from(inspectionRepositories)
		.innerJoin(users, eq(users.id, inspectionRepositories.ownerId))
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(
			and(
				isNull(inspectionRepositories.pausedAt),
				sql`(${inspectionRepositories.accessChange} is null or ${inspectionRepositories.accessChange} in ('moved', 'recovered'))`,
				isNull(topics.schedulePausedAt),
				toOpenAccountFilter(),
				toInspectionCheckDueFilter(now),
				dueTopicIds.length > 0 ? notInArray(inspectionRepositories.topicId, dueTopicIds) : undefined,
			),
		)
		.orderBy(sql`${inspectionRepositories.nextInspectionCheckAt} asc nulls first`, inspectionRepositories.topicId)
		.limit(SCHEDULED_INSPECTION_PAGE_SIZE)
}

// the Inspection Repositories of one page whose scheduled Inspection is due, with their Inspections newest first. each
// of the others stores when the sweep next checks it
async function toDueInspectionRepositories(
	inspectionRepositoryRows: InspectionRepositoryPageRow[],
	now: Date,
): Promise<ScheduledInspectionRepository[]> {
	// read no history for the push schedules whose quiet period has not ended or that hold no push
	const pageInspectionRepositories = inspectionRepositoryRows.map((inspectionRepositoryRow) => ({
		...inspectionRepositoryRow,
		isPush: isPushSchedule(inspectionRepositoryRow),
	}))
	const inspectionHistoriesByTopicId = await loadInspectionHistories(
		pageInspectionRepositories
			.filter((inspectionRepository) => !inspectionRepository.isPush || isInspectionPushDue(inspectionRepository, now))
			.map(({ topicId }) => topicId),
	)

	// each scheduled Topic's moves and skips of its scheduled Inspections
	const scheduleChangesByTopicId = await loadScheduleChanges({
		now,
		topicIds: pageInspectionRepositories.filter(({ isPush }) => !isPush).map(({ topicId }) => topicId),
	})

	// split the due Topics from the ones to check later
	const dueInspectionRepositories: ScheduledInspectionRepository[] = []
	const nextInspectionChecks: NextInspectionCheck[] = []
	for (const pageInspectionRepository of pageInspectionRepositories) {
		const inspectionRepository = {
			...pageInspectionRepository,
			inspectionHistory: inspectionHistoriesByTopicId.get(pageInspectionRepository.topicId) ?? [],
		}

		// the repository's next check, read with its moves and skips
		const scheduleChanges = scheduleChangesByTopicId.get(inspectionRepository.topicId) ?? []
		const nextInspectionCheckAt = toNextInspectionCheckAt({ inspectionRepository, scheduleChanges, now })

		// keep the repository if it is due, or its next check if it is not
		if (nextInspectionCheckAt.getTime() <= now.getTime()) {
			dueInspectionRepositories.push(inspectionRepository)
		} else {
			const { topicId, storedNextInspectionCheckAt } = inspectionRepository
			nextInspectionChecks.push({ topicId, storedNextInspectionCheckAt, nextInspectionCheckAt })
		}
	}

	// store when the sweep next checks each repository that is not due
	await writeNextInspectionChecks(nextInspectionChecks)
	return dueInspectionRepositories
}

// whether the repository is inspected after a push instead of on a calendar, by its owner's plan or its saved choice
function isPushSchedule({
	plan,
	ownerRole,
	inspectionKind,
	githubGrantId,
	scheduledFrequency,
}: InspectionRepositoryPageRow): boolean {
	const isOwnerAdmin = isAdminRole(ownerRole)
	return (
		!!plan &&
		inspectionOwnerFrequency(plan, inspectionKind, !!githubGrantId, scheduledFrequency, isOwnerAdmin) === "push"
	)
}

// when the sweep next checks a Topic: now or earlier if its scheduled Inspection is due, and within a day otherwise.
// a scheduled Topic is read in its time zone with its moves and skips
function toNextInspectionCheckAt({
	inspectionRepository,
	scheduleChanges,
	now,
}: {
	inspectionRepository: ScheduledInspectionRepository & Pick<InspectionRepositoryPageRow, "plan" | "ownerRole">
	scheduleChanges: ScheduledSlotChange[]
	now: Date
}): Date {
	const nextDayMs = now.getTime() + DAY_MS
	const { isPush, inspectionHistory } = inspectionRepository
	if (isPush) {
		// a push is due once its quiet period ends, and a due one waits for the Topic's running Inspection
		const pushDueMs = toInspectionPushDueAt(inspectionRepository)?.getTime() ?? nextDayMs
		const isInspectionRunning = inspectionHistory.some((inspection) => inspection.status === "running")
		const nextCheckMs = isInspectionRunning ? Math.max(pushDueMs, now.getTime() + MINUTE_MS) : pushDueMs
		return new Date(Math.min(nextCheckMs, nextDayMs))
	}

	// the Topic's next scheduled time, no sooner than a day after its last commit read
	const { plan, ownerRole, githubGrantId, inspectionKind, commitCheckedAt } = inspectionRepository
	const { scheduledTime, scheduledDayOfWeek, scheduledFrequency, scheduledWeekOfMonth } = inspectionRepository
	const scheduledTimeZone = inspectionRepository.scheduledTimeZone ?? UTC_TIME_ZONE
	const scheduleOptions = {
		scheduleResumedAt: inspectionRepository.scheduleResumedAt,
		plan,
		isOwnerAdmin: isAdminRole(ownerRole),
		hasInstallation: !!githubGrantId,
		inspectionKind,
		schedule: { scheduledFrequency, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone },
		scheduleChanges,
		inspectionHistory,
	}
	const scheduledMs = toNextScheduledInspectionAt(scheduleOptions).getTime()
	const nextCheckMs = Math.max(scheduledMs, commitCheckedAt ? commitCheckedAt.getTime() + DAY_MS : 0)

	// a due Topic whose month already has its scheduled Inspection waits for the next month in its time zone
	if (nextCheckMs <= now.getTime() && hasReachedMonthlyInspectionLimit({ ...scheduleOptions, now })) {
		const { year, month } = toLocalDateTime(now, scheduledTimeZone)
		const nextMonthStart = { year, month: month + 1, day: 1, hour: 0, minute: 0 }
		const nextMonthMs = toInstantFromLocalTime(nextMonthStart, scheduledTimeZone).getTime()
		return new Date(Math.min(nextMonthMs, nextDayMs))
	}
	return new Date(Math.min(nextCheckMs, nextDayMs))
}

// each Topic's two newest Inspections of every trigger and status, newest first, read through the Topic index
async function loadInspectionHistories(
	topicIds: string[],
): Promise<Map<string, ScheduledInspectionRepository["inspectionHistory"]>> {
	const inspectionHistoriesByTopicId = new Map<string, ScheduledInspectionRepository["inspectionHistory"]>()
	if (topicIds.length === 0) {
		return inspectionHistoriesByTopicId
	}

	// one short read for each Topic, trigger, and status
	const newestInspections = db
		.select({
			topicId: inspections.topicId,
			trigger: inspections.trigger,
			status: inspections.status,
			startedAt: inspections.startedAt,
			id: inspections.id,
			readReasons: inspections.readReasons,
			modulePaths: pinnedModulePaths.as("pinned_module_paths"),
		})
		.from(inspections)
		.where(
			and(
				sql`${inspections.topicId} = schedule_reads.topic_id`,
				sql`${inspections.trigger} = schedule_reads.trigger`,
				sql`${inspections.status} = schedule_reads.status`,
			),
		)
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
		.limit(NEWEST_INSPECTIONS_PER_READ)
		.as("newest_inspections")
	const inspectionRows = await db
		.select({
			topicId: newestInspections.topicId,
			trigger: newestInspections.trigger,
			status: newestInspections.status,
			startedAt: newestInspections.startedAt,
			readReasons: newestInspections.readReasons,
			modulePaths: newestInspections.modulePaths,
		})
		.from(
			sql`(select topic_id, trigger, status from unnest(${sql.param(topicIds)}::text[]) as topic_id cross join unnest(enum_range(null::inspection_trigger)) as trigger cross join unnest(enum_range(null::inspection_status)) as status) as schedule_reads`,
		)
		.crossJoinLateral(newestInspections)
		.orderBy(desc(newestInspections.startedAt), desc(newestInspections.id))

	// group the rows by Topic, newest first
	for (const { topicId, ...inspection } of inspectionRows) {
		if (!topicId) {
			continue
		}

		// add the row to its Topic's history
		const topicInspectionHistory = inspectionHistoriesByTopicId.get(topicId) ?? []
		topicInspectionHistory.push(inspection)
		inspectionHistoriesByTopicId.set(topicId, topicInspectionHistory)
	}
	return inspectionHistoriesByTopicId
}
