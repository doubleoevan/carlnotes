// the Inspection Repositories that the sweep's scheduled Inspections read: the ones not paused whose owner is not
// closing, a page of Topics at a time, and the due ones among them, by a push's quiet period or the Topic's schedule,
// with their Inspections

import { isInspectionPushDue } from "@carlnotes/contracts/inspectionPush"
import {
	hasReachedMonthlyInspectionLimit,
	type InspectionSchedule,
	type ScheduledInspectionHistoryRow,
	toNextScheduledInspectionAt,
} from "@carlnotes/contracts/inspectionSchedule"
import { inspectionFrequency, isEnterprisePlan } from "@carlnotes/contracts/plans"
import { db } from "@carlnotes/db"
import { toOpenAccountFilter } from "@carlnotes/db/accountClosing"
import { authorizedRepositoryColumns, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm"

// how many Inspection Repositories one page of the sweep's read holds, which limits the Topics a history read names
const SCHEDULED_INSPECTION_PAGE_SIZE = 500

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
		isPush: boolean
		hasReadBaseline: boolean
		inspectionHistory: (ScheduledInspectionHistoryRow & { modulePaths: string[] | null })[]
	}

// an Inspection Repository as one page of the read returns it, with its owner's plan, before its Inspections are read
type InspectionRepositoryPageRow = ScheduledInspectionRepositoryColumns &
	InspectionSchedule &
	Pick<typeof users.$inferSelect, "plan"> & { hasReadBaseline: boolean }

// read the Inspection Repositories that are not paused and whose scheduled Inspection is due, with their Inspections, a
// page of Topics at a time so no read names more Topics than one page
export async function loadScheduledInspectionRepositories(now: Date): Promise<ScheduledInspectionRepository[]> {
	// the due Inspection Repositories so far, and the last Topic the previous page read
	const dueInspectionRepositories: ScheduledInspectionRepository[] = []
	let afterTopicId: string | undefined
	while (true) {
		// one page of Inspection Repositories, and the due ones among them
		const inspectionRepositoryRows = await loadInspectionRepositoryPage(afterTopicId)
		dueInspectionRepositories.push(...(await toDueInspectionRepositories(inspectionRepositoryRows, now)))

		// a short page is the last one
		if (inspectionRepositoryRows.length < SCHEDULED_INSPECTION_PAGE_SIZE) {
			return dueInspectionRepositories
		}
		afterTopicId = inspectionRepositoryRows.at(-1)?.topicId
	}
}

// one page of the Inspection Repositories that are not paused and whose owner is not closing, by Topic after the
// cursor, with their scheduled time, weekday, and week of the month
function loadInspectionRepositoryPage(afterTopicId: string | undefined): Promise<InspectionRepositoryPageRow[]> {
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
			plan: users.plan,
			githubGrantId: inspectionRepositories.githubGrantId,
			firstPushAt: inspectionRepositories.firstPushAt,
			latestPushAt: inspectionRepositories.latestPushAt,
			lastPushInspectionAt: inspectionRepositories.lastPushInspectionAt,
			scheduledFrequency: inspectionRepositories.scheduledFrequency,
			hasReadBaseline: sql<boolean>`${inspectionRepositories.readBaseline} is not null`,
		})
		.from(inspectionRepositories)
		.innerJoin(users, eq(users.id, inspectionRepositories.ownerId))
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(
			and(
				isNull(inspectionRepositories.pausedAt),
				toOpenAccountFilter(),
				afterTopicId ? gt(inspectionRepositories.topicId, afterTopicId) : undefined,
			),
		)
		.orderBy(inspectionRepositories.topicId)
		.limit(SCHEDULED_INSPECTION_PAGE_SIZE)
}

// the Inspection Repositories of one page whose scheduled Inspection is due, with their Inspections newest first
async function toDueInspectionRepositories(
	inspectionRepositoryRows: InspectionRepositoryPageRow[],
	now: Date,
): Promise<ScheduledInspectionRepository[]> {
	// leave out the push schedules whose quiet period has not ended, and read no history for a page with no candidate
	const candidateInspectionRepositories = inspectionRepositoryRows
		.map((inspectionRepositoryRow) => ({
			...inspectionRepositoryRow,
			isPush:
				!!inspectionRepositoryRow.plan &&
				isEnterprisePlan(inspectionRepositoryRow.plan) &&
				inspectionFrequency(
					inspectionRepositoryRow.plan,
					inspectionRepositoryRow.inspectionKind,
					!!inspectionRepositoryRow.githubGrantId,
				) === "push",
		}))
		.filter((inspectionRepository) => !inspectionRepository.isPush || isInspectionPushDue(inspectionRepository, now))
	if (candidateInspectionRepositories.length === 0) {
		return []
	}

	// each Topic's two newest Inspections, its two newest of each trigger, and its newest of each status and trigger
	const recentInspectionIds = db
		.select({
			id: inspections.id,
			recent:
				sql<number>`row_number() over(partition by ${inspections.topicId} order by ${inspections.startedAt} desc,${inspections.id} desc)`.as(
					"recent",
				),
			byTrigger:
				sql<number>`row_number() over(partition by ${inspections.topicId},${inspections.trigger} order by ${inspections.startedAt} desc,${inspections.id} desc)`.as(
					"by_trigger",
				),
			byStatus:
				sql<number>`row_number() over(partition by ${inspections.topicId},${inspections.status},${inspections.trigger} order by ${inspections.startedAt} desc,${inspections.id} desc)`.as(
					"by_status",
				),
		})
		.from(inspections)
		.where(
			inArray(
				inspections.topicId,
				candidateInspectionRepositories.map((inspectionRepository) => inspectionRepository.topicId),
			),
		)
		.as("recent_inspections")
	const inspectionRows = await db
		.select({
			topicId: inspections.topicId,
			trigger: inspections.trigger,
			status: inspections.status,
			startedAt: inspections.startedAt,
			modulePaths: pinnedModulePaths,
		})
		.from(inspections)
		.where(
			inArray(
				inspections.id,
				db
					.select({ id: recentInspectionIds.id })
					.from(recentInspectionIds)
					.where(
						or(
							lt(recentInspectionIds.recent, 3),
							lt(recentInspectionIds.byTrigger, 3),
							eq(recentInspectionIds.byStatus, 1),
						),
					),
			),
		)
		.orderBy(desc(inspections.startedAt), desc(inspections.id))

	// group the rows by Topic, newest first
	const inspectionHistoriesByTopicId = new Map<string, typeof inspectionRows>()
	for (const inspectionRow of inspectionRows) {
		if (!inspectionRow.topicId) {
			continue
		}

		// add the row to its Topic's history
		const topicInspectionHistory = inspectionHistoriesByTopicId.get(inspectionRow.topicId) ?? []
		topicInspectionHistory.push(inspectionRow)
		inspectionHistoriesByTopicId.set(inspectionRow.topicId, topicInspectionHistory)
	}

	// keep the Topics a push or the schedule makes due
	return candidateInspectionRepositories
		.map((inspectionRepository) => ({
			...inspectionRepository,
			inspectionHistory: inspectionHistoriesByTopicId.get(inspectionRepository.topicId) ?? [],
		}))
		.filter(
			({
				plan,
				isPush,
				firstPushAt,
				latestPushAt,
				lastPushInspectionAt,
				githubGrantId,
				inspectionKind,
				scheduledTime,
				scheduledDayOfWeek,
				scheduledFrequency,
				scheduledWeekOfMonth,
				inspectionHistory,
			}) => {
				// a push is due once its quiet period ends, if no Inspection of the Topic is running
				if (isPush) {
					return (
						!inspectionHistory.some((inspection) => inspection.status === "running") &&
						isInspectionPushDue({ firstPushAt, latestPushAt, lastPushInspectionAt }, now)
					)
				}

				// a scheduled Topic is due once its next scheduled time has passed
				const topicSchedule = { scheduledFrequency, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth }
				const isDue =
					toNextScheduledInspectionAt({
						plan,
						hasInstallation: !!githubGrantId,
						inspectionKind,
						schedule: topicSchedule,
						inspectionHistory,
					}).getTime() <= now.getTime()
				return (
					isDue &&
					!hasReachedMonthlyInspectionLimit({
						plan,
						hasInstallation: !!githubGrantId,
						inspectionKind,
						schedule: topicSchedule,
						inspectionHistory,
						now,
					})
				)
			},
		)
}
