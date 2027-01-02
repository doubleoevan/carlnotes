// the sweep's scheduled Inspections: each inspection Topic whose kind's frequencyDays have passed is read once a day at
// its default branch, a quiet repository starts nothing, and a moved commit or changed module paths ask the start
// gate, whose refusal for budget sends the owner one notice a UTC month. it runs under the sweep's job lease

import { isInspectionEnabled } from "@carlnotes/contracts/enums"
import { DAY_MS, HOUR_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { hasInspectionPlan, loadEligibleInspectionTopicIds } from "@carlnotes/db/inspectionPlan"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { createGitHubRepositoryReader } from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import { previewInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import {
	pauseInspectionRepository,
	readRepositoryOrPauseReason,
	sendInspectionRepositoryNotice,
} from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import { isSameModulePaths } from "@carlnotes/pipeline/inspections/inspectionStartChecks"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { startInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNull, lt, or, sql } from "drizzle-orm"
import {
	loadScheduledInspectionRepositories,
	type ScheduledInspectionRepository,
	writeNextInspectionChecks,
} from "./scheduledInspectionRepositories"

// what one sweep did with the scheduled inspection Topics
export type ScheduledInspectionSummary = {
	scheduled: number
	started: number
	unchanged: number
	paused: number
	skippedForBudget: number
	failed: number
}

// how many due Topics the sweep reads at once
const SCHEDULED_INSPECTION_CONCURRENCY = 4

// how long until the sweep checks a Topic again if its owner's plan or its kind may not inspect it
const NOT_READ_RECHECK_DELAY_MS = HOUR_MS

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

	// a few due Topics at a time, under the lease
	const scheduledInspectionRepositories = await loadScheduledInspectionRepositories(now)
	summary.scheduled = scheduledInspectionRepositories.length
	const deferredChecks: Parameters<typeof writeNextInspectionChecks>[0] = []
	// Ask only for the plans of Topics eligible for a repository read.
	signal.throwIfAborted()
	const eligibleRepositories = scheduledInspectionRepositories.filter((repository) =>
		needsRepositoryRead(repository, now),
	)
	const planTopicIds = await loadEligibleInspectionTopicIds(eligibleRepositories).catch((error: unknown) => {
		signal.throwIfAborted()
		reportError(error, "inspection", { step: "schedule", topicCount: String(eligibleRepositories.length) })
		return null
	})

	// Process each due Topic under the sweep lease.
	await runWithConcurrency(
		scheduledInspectionRepositories,
		SCHEDULED_INSPECTION_CONCURRENCY,
		async (inspectionRepository) => {
			signal.throwIfAborted()
			try {
				// each outcome that the summary counts
				const startOutcome = await startScheduledInspection({ inspectionRepository, now, reader, signal, planTopicIds })
				if (startOutcome === "notRead") {
					// the sweep stored its own time as this Topic's next check
					const { topicId } = inspectionRepository
					const nextInspectionCheckAt = new Date(now.getTime() + NOT_READ_RECHECK_DELAY_MS)
					deferredChecks.push({ topicId, storedNextInspectionCheckAt: now.toISOString(), nextInspectionCheckAt })
				} else if (startOutcome !== "notStarted") {
					summary[startOutcome] += 1
				}
			} catch (error) {
				// Losing the lease stops the entire sweep, including on its last Topic.
				signal.throwIfAborted()

				// A Topic failure leaves the next Topic scheduled.
				reportError(error, "inspection", { step: "schedule", topicId: inspectionRepository.topicId })
				summary.failed += 1
			}
		},
	)

	// Delay unread Topics together, unless the lease expired or a newer schedule took their place.
	signal.throwIfAborted()
	if (deferredChecks.length) {
		try {
			await writeNextInspectionChecks(deferredChecks)
		} catch (error) {
			// Leave every unwritten Topic due for the next sweep.
			signal.throwIfAborted()
			reportError(error, "inspection", { step: "schedule", topicCount: String(deferredChecks.length) })
			summary.failed += deferredChecks.length
		}
	}
	return summary
}

// Leave a disabled kind or a recent scheduled read for the next check.
function needsRepositoryRead(repository: ScheduledInspectionRepository, now: Date): boolean {
	const { inspectionKind, commitCheckedAt, isPush } = repository
	return (
		isInspectionEnabled(inspectionKind) &&
		(isPush || !commitCheckedAt || now.getTime() - commitCheckedAt.getTime() >= DAY_MS)
	)
}

// read one due Topic's repository once a day and start its scheduled Inspection if its commit or module paths moved
async function startScheduledInspection({
	inspectionRepository,
	planTopicIds,
	now,
	reader,
	signal,
}: {
	signal: AbortSignal
	planTopicIds: Set<string> | null
	inspectionRepository: ScheduledInspectionRepository
	now: Date
	reader: RepositoryReader
}): Promise<ScheduledInspectionOutcome> {
	// Fall back to an isolated live check only if the page query failed.
	const { topicId, ownerId, githubRepositoryId, inspectionKind } = inspectionRepository
	const hasPlan =
		planTopicIds?.has(topicId) ??
		(needsRepositoryRead(inspectionRepository, now) &&
			(await hasInspectionPlan(ownerId, "execution", githubRepositoryId, { inspectionKind })))
	if (!hasPlan) {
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
	// estimate the whole next read before reserving. no partial incremental reservation can strand a scheduled Inspection
	const quote = inspectionRepository.hasReadBaseline
		? await previewInspectionRead(topicId, null, { ownerFull: false })
		: undefined
	if (quote === null) {
		return "notStarted"
	}
	// The lease can expire during the commit timestamp write.
	signal.throwIfAborted()
	const startResult = await startInspection({
		...(quote ? { quote } : {}),
		topicId,
		trigger: "scheduled",
		scheduleResumedAt: inspectionRepository.scheduleResumedAt ?? null,
		startedByUserId: null,
		reader: selectedReader,
	})
	signal.throwIfAborted()
	if (startResult.status === "started") {
		trackBotEvent("inspection_requested", "worker", { entryPoint: "worker", trigger: "scheduled" })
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

	// unchanged if the last succeeded Inspection read this commit and these module paths and made all of its checks
	const lastSucceeded = inspectionHistory.find(({ status }) => status === "succeeded")
	return (
		lastSucceeded !== undefined &&
		!lastSucceeded.readReasons?.includes("incomplete") &&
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
