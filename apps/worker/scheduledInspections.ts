// the sweep's scheduled Inspections: each inspection Topic whose kind's frequencyDays have passed is read once a day at
// its default branch, a quiet repository starts nothing, and a moved commit or changed module paths ask the start
// gate, whose refusal for budget sends the owner one notice a UTC month. it runs under the sweep's job lease

import {
	hasMonthlyScheduledInspection,
	type InspectionSchedule,
	type ScheduledInspectionHistoryRow,
	toNextScheduledInspectionAt,
} from "@carlnotes/contracts/inspectionSchedule"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { hasInspectionPlan } from "@carlnotes/db/authorization"
import { inspections, topicRepositories } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import {
	isInspectionSwitchedOff,
	isSameModulePaths,
	startInspection,
} from "@carlnotes/pipeline/inspections/startInspection"
import {
	pauseTopicRepository,
	readRepositoryOrPauseReason,
	sendTopicRepositoryNotice,
} from "@carlnotes/pipeline/inspections/topicRepositoryPause"
import { reportError } from "@carlnotes/server/monitoring"
import { and, desc, eq, inArray, isNull, lt, or } from "drizzle-orm"

// what one sweep did with the scheduled inspection Topics
export type ScheduledInspectionSummary = {
	scheduled: number
	started: number
	unchanged: number
	paused: number
	skippedForBudget: number
	failed: number
}

// the Topic Repository's columns the schedule reads
type ScheduledTopicRepositoryColumns = Pick<
	typeof topicRepositories.$inferSelect,
	| "topicId"
	| "ownerId"
	| "inspectionKind"
	| "githubRepositoryId"
	| "modulePaths"
	| "inspectedCommitSha"
	| "commitCheckedAt"
>

// a Topic Repository the schedule reads, its Topic's schedule, and its Inspections newest first
type ScheduledTopicRepository = ScheduledTopicRepositoryColumns &
	InspectionSchedule & { inspectionHistory: (ScheduledInspectionHistoryRow & { modulePaths: string[] | null })[] }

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
	const scheduledTopicRepositories = await loadScheduledTopicRepositories(now)
	summary.scheduled = scheduledTopicRepositories.length
	for (const topicRepository of scheduledTopicRepositories) {
		signal.throwIfAborted()
		try {
			// each outcome that the summary counts
			const outcome = await startScheduledInspection({ topicRepository, now, reader, signal })
			if (outcome !== "notRead" && outcome !== "notStarted") {
				summary[outcome] += 1
			}
		} catch (error) {
			// Losing the lease stops the entire sweep, including on its last Topic.
			signal.throwIfAborted()

			// A Topic failure leaves the next Topic scheduled.
			reportError(error, "inspection", { step: "schedule", topicId: topicRepository.topicId })
			summary.failed += 1
		}
	}
	return summary
}

// read the Topic Repositories that are not paused and whose scheduled Inspection is due, with their Inspections
async function loadScheduledTopicRepositories(now: Date): Promise<ScheduledTopicRepository[]> {
	// the Topic Repositories that are not paused, with their scheduled time, weekday, and week of the month
	const topicRepositoryRows = await db
		.select({
			topicId: topicRepositories.topicId,
			ownerId: topicRepositories.ownerId,
			inspectionKind: topicRepositories.inspectionKind,
			githubRepositoryId: topicRepositories.githubRepositoryId,
			modulePaths: topicRepositories.modulePaths,
			inspectedCommitSha: topicRepositories.inspectedCommitSha,
			commitCheckedAt: topicRepositories.commitCheckedAt,
			scheduledTime: topics.scheduledTime,
			scheduledDayOfWeek: topics.scheduledDayOfWeek,
			scheduledWeekOfMonth: topicRepositories.scheduledWeekOfMonth,
		})
		.from(topicRepositories)
		.innerJoin(topics, eq(topics.id, topicRepositories.topicId))
		.where(isNull(topicRepositories.pausedAt))

	// with no Topic Repository, there are no Inspections to read
	if (topicRepositoryRows.length === 0) {
		return []
	}

	// ponytail: every Inspection of each Topic is read, about twelve a year for a monthly kind. read the latest few
	// with a lateral join if the history grows
	const inspectionRows = await db
		.select({
			topicId: inspections.topicId,
			trigger: inspections.trigger,
			status: inspections.status,
			startedAt: inspections.startedAt,
			modulePaths: inspections.modulePaths,
		})
		.from(inspections)
		.where(
			inArray(
				inspections.topicId,
				topicRepositoryRows.map(({ topicId }) => topicId),
			),
		)
		.orderBy(desc(inspections.startedAt))

	// each Topic with its Inspections, kept if its next scheduled Inspection is due and its month allows one
	return topicRepositoryRows
		.map((topicRepositoryRow) => ({
			...topicRepositoryRow,
			inspectionHistory: inspectionRows.filter(({ topicId }) => topicId === topicRepositoryRow.topicId),
		}))
		.filter(({ inspectionKind, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, inspectionHistory }) => {
			const schedule = { scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth }
			const isDue =
				toNextScheduledInspectionAt({ inspectionKind, schedule, inspectionHistory }).getTime() <= now.getTime()
			return isDue && !hasMonthlyScheduledInspection({ inspectionKind, schedule, inspectionHistory, now })
		})
}

// read one due Topic's repository once a day and start its scheduled Inspection if its commit or module paths moved
async function startScheduledInspection({
	topicRepository,
	now,
	reader,
	signal,
}: {
	signal: AbortSignal
	topicRepository: ScheduledTopicRepository
	now: Date
	reader: RepositoryReader
}): Promise<ScheduledInspectionOutcome> {
	// an owner off the plan, and a repository read in the last day, read nothing
	const { topicId, ownerId, githubRepositoryId, commitCheckedAt } = topicRepository
	if (!(await hasInspectionPlan(ownerId))) {
		return "notRead"
	}
	if (commitCheckedAt && now.getTime() - commitCheckedAt.getTime() < DAY_MS) {
		return "notRead"
	}

	// the repository's metadata, where an archived, private, or deleted repository pauses the Topic Repository
	const repository = await readRepositoryOrPauseReason(reader, githubRepositoryId)
	signal.throwIfAborted()
	if ("pauseReason" in repository) {
		await pauseTopicRepository({ topicId, pauseReason: repository.pauseReason })
		return "paused"
	}

	// the day's one commit read, where a commit that has not moved, with the module paths the last succeeded Inspection
	// read, starts nothing
	const commitSha = await reader.readDefaultBranchCommit(repository)
	signal.throwIfAborted()
	await writeCommitCheckedAt(topicId, now)
	if (isUnchanged(topicRepository, commitSha)) {
		return "unchanged"
	}

	// The lease can expire during the commit timestamp write.
	signal.throwIfAborted()
	const startResult = await startInspection({ topicId, trigger: "scheduled", startedByUserId: null, reader })
	signal.throwIfAborted()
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
	{ inspectedCommitSha, modulePaths, inspectionHistory }: ScheduledTopicRepository,
	commitSha: string,
): boolean {
	const lastSucceeded = inspectionHistory.find(({ status }) => status === "succeeded")
	return (
		lastSucceeded !== undefined &&
		inspectedCommitSha === commitSha &&
		isSameModulePaths(lastSucceeded.modulePaths, modulePaths)
	)
}

// write when the sweep last read the Topic's commit
async function writeCommitCheckedAt(topicId: string, now: Date): Promise<void> {
	await db.update(topicRepositories).set({ commitCheckedAt: now }).where(eq(topicRepositories.topicId, topicId))
}

// send the owner the notice that a scheduled Inspection was skipped for budget, once a UTC month, recording its month
// before the send so a second skip in the month writes and sends nothing
async function sendBudgetSkippedNotice(topicId: string, now: Date): Promise<void> {
	// the month's notice time, written only if none was written this month
	const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
	const [noticedTopicRepository] = await db
		.update(topicRepositories)
		.set({ budgetNoticeSentAt: now })
		.where(
			and(
				eq(topicRepositories.topicId, topicId),
				or(isNull(topicRepositories.budgetNoticeSentAt), lt(topicRepositories.budgetNoticeSentAt, monthStart)),
			),
		)
		.returning({ githubOwner: topicRepositories.githubOwner, githubName: topicRepositories.githubName })
	if (!noticedTopicRepository) {
		return
	}

	// the notice, under a delivery id that names the month
	const monthKey = monthStart.toISOString().slice(0, 7)
	await sendTopicRepositoryNotice({
		topicId,
		...noticedTopicRepository,
		deliveryId: `${topicId}/budget/${monthKey}`,
		notice: { noticeKind: "budgetSkipped" },
	})
}
