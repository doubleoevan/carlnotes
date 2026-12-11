import { isInspectionEnabled } from "@carlnotes/contracts/enums"
import { isInspectionPushDue } from "@carlnotes/contracts/inspectionPush"
import { inspectionFrequency, isEnterprisePlan } from "@carlnotes/contracts/plans"
import { authorizedRepositoryColumns, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { users } from "@carlnotes/db/schema/users"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
// the sweep's scheduled Inspections: each inspection Topic whose kind's frequencyDays have passed is read once a day at
// its default branch, a quiet repository starts nothing, and a moved commit or changed module paths ask the start
// gate, whose refusal for budget sends the owner one notice a UTC month. it runs under the sweep's job lease

import {
	hasReachedMonthlyInspectionLimit,
	type InspectionSchedule,
	type ScheduledInspectionHistoryRow,
	toNextScheduledInspectionAt,
} from "@carlnotes/contracts/inspectionSchedule"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { hasInspectionPlan } from "@carlnotes/db/authorization"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { previewInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import {
	pauseInspectionRepository,
	readRepositoryOrPauseReason,
	sendInspectionRepositoryNotice,
} from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import {
	isInspectionSwitchedOff,
	isSameModulePaths,
	startInspection,
} from "@carlnotes/pipeline/inspections/startInspection"
import { reportError } from "@carlnotes/server/monitoring"
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm"

// what one sweep did with the scheduled inspection Topics
export type ScheduledInspectionSummary = {
	scheduled: number
	started: number
	unchanged: number
	paused: number
	skippedForBudget: number
	failed: number
}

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
type ScheduledInspectionRepository = ScheduledInspectionRepositoryColumns &
	InspectionSchedule & {
		isPush: boolean
		hasBaseline: boolean
		inspectionHistory: (ScheduledInspectionHistoryRow & { modulePaths: string[] | null })[]
	}

// what the sweep did with one Topic
type ScheduledInspectionOutcome = "started" | "unchanged" | "paused" | "skippedForBudget" | "notRead" | "notStarted"

// the sweep's moment, its lease's signal, and the reader that reads each repository
type StartScheduledInspectionsOptions = { now: Date; signal: AbortSignal; reader?: RepositoryReader }

/**
 * Starts the scheduled Inspections of the inspection Topics that are due, checking the lease's signal before each one.
 * An admin's pause starts nothing and reads nothing, so every Topic stays scheduled. A Topic whose read or start throws
 * is reported and passed over.
 */
export async function startScheduledInspections({
	now,
	signal,
	reader = createGitHubRepositoryReader(),
}: StartScheduledInspectionsOptions): Promise<ScheduledInspectionSummary> {
	// an admin's pause leaves every Topic scheduled for a later sweep
	const summary: ScheduledInspectionSummary = {
		scheduled: 0,
		started: 0,
		unchanged: 0,
		paused: 0,
		skippedForBudget: 0,
		failed: 0,
	}
	signal.throwIfAborted()
	if (await isInspectionSwitchedOff()) {
		return summary
	}

	// each due Topic in turn, under the lease
	const scheduledInspectionRepositories = await loadScheduledInspectionRepositories(now)
	summary.scheduled = scheduledInspectionRepositories.length
	for (const inspectionRepository of scheduledInspectionRepositories) {
		signal.throwIfAborted()
		try {
			// each outcome that the summary counts
			const outcome = await startScheduledInspection({ inspectionRepository, now, reader, signal })
			if (outcome !== "notRead" && outcome !== "notStarted") {
				summary[outcome] += 1
			}
		} catch (error) {
			// Losing the lease stops the entire sweep, including on its last Topic.
			signal.throwIfAborted()

			// A Topic failure leaves the next Topic scheduled.
			reportError(error, "inspection", { step: "schedule", topicId: inspectionRepository.topicId })
			summary.failed += 1
		}
	}
	return summary
}

// read the Inspection Repositories that are not paused and whose scheduled Inspection is due, with their Inspections
async function loadScheduledInspectionRepositories(now: Date): Promise<ScheduledInspectionRepository[]> {
	// the Inspection Repositories that are not paused, with their scheduled time, weekday, and week of the month
	const inspectionRepositoryRows = await db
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
			hasBaseline: sql<boolean>`${inspectionRepositories.readBaseline} is not null`,
		})
		.from(inspectionRepositories)
		.innerJoin(users, eq(users.id, inspectionRepositories.ownerId))
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(isNull(inspectionRepositories.pausedAt))

	// with no Inspection Repository, there are no Inspections to read
	// Eliminate idle push schedules before reading any inspection history.
	const candidates = inspectionRepositoryRows
		.map((row) => ({
			...row,
			isPush:
				!!row.plan &&
				isEnterprisePlan(row.plan) &&
				inspectionFrequency(row.plan, row.inspectionKind, !!row.githubGrantId) === "push",
		}))
		.filter((row) => !row.isPush || isInspectionPushDue(row, now))
	if (candidates.length === 0) {
		return []
	}

	// The two most recent starts drive retry rules. Calendar checks also need the last scheduled success and latest selected modules.
	const recentIds = db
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
				candidates.map((row) => row.topicId),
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
					.select({ id: recentIds.id })
					.from(recentIds)
					.where(or(lt(recentIds.recent, 3), lt(recentIds.byTrigger, 3), eq(recentIds.byStatus, 1))),
			),
		)
		.orderBy(desc(inspections.startedAt), desc(inspections.id))

	// Preserve descending start order while grouping once for every eligible Topic.
	const histories = new Map<string, typeof inspectionRows>()
	for (const row of inspectionRows) {
		if (!row.topicId) {
			continue
		}

		// add the row to its Topic's history
		const history = histories.get(row.topicId) ?? []
		history.push(row)
		histories.set(row.topicId, history)
	}

	// keep the Topics a push or the schedule makes due
	return candidates
		.map((row) => ({ ...row, inspectionHistory: histories.get(row.topicId) ?? [] }))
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
						!inspectionHistory.some((row) => row.status === "running") &&
						isInspectionPushDue({ firstPushAt, latestPushAt, lastPushInspectionAt }, now)
					)
				}

				// a scheduled Topic is due once its next scheduled time has passed
				const schedule = { scheduledFrequency, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth }
				const isDue =
					toNextScheduledInspectionAt({
						plan,
						hasInstallation: !!githubGrantId,
						inspectionKind,
						schedule,
						inspectionHistory,
					}).getTime() <= now.getTime()
				return (
					isDue &&
					!hasReachedMonthlyInspectionLimit({
						plan,
						hasInstallation: !!githubGrantId,
						inspectionKind,
						schedule,
						inspectionHistory,
						now,
					})
				)
			},
		)
}

// read one due Topic's repository once a day and start its scheduled Inspection if its commit or module paths moved
async function startScheduledInspection({
	inspectionRepository,
	now,
	reader,
	signal,
}: {
	signal: AbortSignal
	inspectionRepository: ScheduledInspectionRepository
	now: Date
	reader: RepositoryReader
}): Promise<ScheduledInspectionOutcome> {
	// a kind switched off and an owner off the plan read nothing
	const { topicId, ownerId, githubRepositoryId, commitCheckedAt } = inspectionRepository
	if (
		!isInspectionEnabled(inspectionRepository.inspectionKind) ||
		!(await hasInspectionPlan(ownerId, "execution", githubRepositoryId, inspectionRepository.inspectionKind))
	) {
		return "notRead"
	}

	// a scheduled read waits a day after the last one
	if (!inspectionRepository.isPush && commitCheckedAt && now.getTime() - commitCheckedAt.getTime() < DAY_MS) {
		return "notRead"
	}

	// the repository's metadata, where an archived, private, or deleted repository pauses the Inspection Repository
	const selectedReader = inspectionRepository.githubGrantId ? await inspectionRepositoryReader(topicId) : reader
	const repository = await readRepositoryOrPauseReason(selectedReader, githubRepositoryId)
	signal.throwIfAborted()
	if ("pauseReason" in repository) {
		await pauseInspectionRepository({ topicId, pauseReason: repository.pauseReason })
		return "paused"
	}

	// the day's one commit read, where a commit that has not moved, with the module paths the last succeeded Inspection
	// read, starts nothing
	const commitSha = await selectedReader.readDefaultBranchCommit(repository)
	signal.throwIfAborted()
	if (!inspectionRepository.isPush) {
		await writeCommitCheckedAt(topicId, now)
	}

	// an unchanged commit settles the push and starts nothing
	if (isUnchanged(inspectionRepository, commitSha)) {
		await settlePush(inspectionRepository, null)
		return "unchanged"
	}

	return admitScheduledInspection(inspectionRepository, selectedReader, signal, now)
}
async function admitScheduledInspection(
	inspectionRepository: ScheduledInspectionRepository,
	selectedReader: RepositoryReader,
	signal: AbortSignal,
	now: Date,
): Promise<ScheduledInspectionOutcome> {
	const { topicId } = inspectionRepository
	// Price a complete manifest before reserving. No partial incremental hold can strand a scheduled run.
	const quote = inspectionRepository.hasBaseline ? await previewInspectionRead(topicId, null, false) : undefined
	if (quote === null) {
		return "notStarted"
	}
	// The lease can expire during the commit timestamp write.
	signal.throwIfAborted()
	const startResult = await startInspection({
		...(quote ? { quote } : {}),
		topicId,
		trigger: "scheduled",
		startedByUserId: null,
		reader: selectedReader,
	})
	signal.throwIfAborted()
	if (startResult.status === "started") {
		await settlePush(inspectionRepository, now)
	}
	if (startResult.status === "started" && quote?.reasons.includes("coverage")) {
		await sendInspectionRepositoryNotice({
			topicId,
			githubOwner: "selected",
			githubName: "repository",
			deliveryId: `${topicId}/full/${startResult.inspectionId}`,
			notice: { noticeKind: "fullRead" },
		})
	}
	if (startResult.status === "started" || startResult.status === "underWay") {
		return "started"
	}

	// a start the gate refused for budget sends the month's one notice, and the commit is read again tomorrow
	if (startResult.status === "refused" && startResult.refusal === "short") {
		await sendBudgetSkippedNotice(topicId, now)
		return "skippedForBudget"
	}

	// any other refusal, and a workflow that could not start, leave the Topic for the next day's read
	return "notStarted"
}

// whether the default branch's commit is the last succeeded Inspection's and the module paths are the ones it read
function isUnchanged(
	{ inspectionKind, inspectedCommitSha, modulePaths, inspectionHistory }: ScheduledInspectionRepository,
	commitSha: string,
): boolean {
	// Package releases can change even when the repository stays still.
	if (inspectionKind === "upgrades") {
		return false
	}

	// unchanged if the last succeeded Inspection read this commit and these module paths
	const lastSucceeded = inspectionHistory.find(({ status }) => status === "succeeded")
	return (
		lastSucceeded !== undefined &&
		inspectedCommitSha === commitSha &&
		isSameModulePaths(lastSucceeded.modulePaths, modulePaths)
	)
}

// write when the sweep last read the Topic's commit
async function writeCommitCheckedAt(topicId: string, now: Date): Promise<void> {
	await db
		.update(inspectionRepositories)
		.set({ commitCheckedAt: now })
		.where(eq(inspectionRepositories.topicId, topicId))
}

// send the owner the notice that a scheduled Inspection was skipped for budget, once a UTC month, recording its month
// before the send so a second skip in the month writes and sends nothing
async function sendBudgetSkippedNotice(topicId: string, now: Date): Promise<void> {
	// the month's notice time, written only if none was written this month
	const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
	const [noticedInspectionRepository] = await db
		.update(inspectionRepositories)
		.set({ budgetNoticeSentAt: now })
		.where(
			and(
				eq(inspectionRepositories.topicId, topicId),
				or(
					isNull(inspectionRepositories.budgetNoticeSentAt),
					lt(inspectionRepositories.budgetNoticeSentAt, monthStart),
				),
			),
		)
		.returning({ githubOwner: inspectionRepositories.githubOwner, githubName: inspectionRepositories.githubName })
	if (!noticedInspectionRepository) {
		return
	}

	// the notice, under a delivery id that names the month
	const monthKey = monthStart.toISOString().slice(0, 7)
	await sendInspectionRepositoryNotice({
		topicId,
		...noticedInspectionRepository,
		deliveryId: `${topicId}/budget/${monthKey}`,
		notice: { noticeKind: "budgetSkipped" },
	})
}

// Leave a newer delivery pending if a commit arrived between the read and the admission transaction.
async function settlePush(repository: ScheduledInspectionRepository, startedAt: Date | null): Promise<void> {
	if (!repository.isPush || !repository.latestPushAt) {
		return
	}
	const table = inspectionRepositories
	// Compare and clear the observed delivery in the same update that stamps the cooldown.
	const isSameDelivery = eq(table.latestPushAt, repository.latestPushAt)
	await db
		.update(table)
		.set({
			...(startedAt ? { lastPushInspectionAt: startedAt } : {}),
			firstPushAt: sql`case when ${isSameDelivery} then null else ${table.firstPushAt} end`,
			latestPushAt: sql`case when ${isSameDelivery} then null else ${table.latestPushAt} end`,
		})
		.where(eq(table.topicId, repository.topicId))
}
