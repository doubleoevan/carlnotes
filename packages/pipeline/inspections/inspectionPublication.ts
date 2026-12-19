import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import {
	type InspectionWithoutReadEvidence,
	inspectionColumnsWithoutReadEvidence,
} from "@carlnotes/db/inspectionMetadata"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import {
	inspectionModelCalls,
	inspectionReportedFindings,
	inspectionRepositories,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { captureInspectionEnding, reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray, sql } from "drizzle-orm"
import { settleBufferedInspectionSpeech } from "../podcast/inspectionSpeech"
import {
	INSPECTION_PODCAST_EPISODE_RECORDING_MS,
	INSPECTION_RECORDING_PAUSE_WAIT_MS,
	MAX_TOPIC_VIDEO_RENDER_MS,
} from "../stageTimeouts"
import { compareInspectionFindings } from "./compareInspectionFindings"
import { readInspectionCommitPages } from "./inspectionCommitPages"
import { readInspectionStep } from "./inspectionCost"
import { readInspectionProgress } from "./inspectionProgress"
import { checkInspectionRepositoryPause } from "./inspectionRepositoryPause"
import { endFailedInspection, pendingMediaCleanup, writeInspectionStage } from "./inspectionStages"
import { countPartialReadLines } from "./inspectionSubjectUsage"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { loadPinnedInspection } from "./pinnedInspection"
import { sendInspectionEmail } from "./sendInspectionEmail"
import { stoppedInspectionTitle } from "./writeInspectionFindingTitles"

type InspectionPublicationOptions = {
	inspectionId: string
	gaps?: InspectionGap[]
	withoutComparison?: boolean
	atDeadline?: boolean
	interrupted?: boolean
}

/**
 * Publishes verified work even if a worker lost its result or the comparison failed.
 */
export async function publishRecoveredInspection({
	inspectionId,
	gaps = [],
	withoutComparison = false,
	atDeadline = false,
	interrupted = false,
}: InspectionPublicationOptions): Promise<"empty" | "pending" | "published"> {
	// recover only the original Topic's progress
	const [inspectionRow] = await db
		.select(inspectionColumnsWithoutReadEvidence)
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	if (inspectionRow?.status === "succeeded") {
		return "published"
	}
	// require a live Topic and a pinned commit.
	if (
		!inspectionRow?.topicId ||
		!inspectionRow.commitSha ||
		inspectionRow.status !== "running" ||
		inspectionRow.progressRevision == null
	) {
		return "empty"
	}
	// recover only the work committed for this Inspection
	const progress = await readInspectionProgress(inspectionId, inspectionRow.topicId)
	const findingPass = progress?.pass
	const spentDollars = Number(inspectionRow.cost) + inspectionRow.customerModelCents / 100

	// unresolved usage cannot be assumed to be free
	const [unsettledAttempt] = await db
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(
			and(
				eq(inspectionModelCalls.inspectionId, inspectionId),
				sql`(${inspectionModelCalls.pendingCents}>0 or ${inspectionModelCalls.measurement}->>'status'='pending')`,
			),
		)
		.limit(1)
	// allow a publication before any spend after an explicit Stop or after a deploy interrupted the pass
	const hasEvidence = Boolean(
		inspectionRow.stopRequestedAt ||
			findingPass?.isIncrementalReadInterrupted ||
			findingPass?.ending?.status === "stoppedAtBudget" ||
			spentDollars > 0 ||
			findingPass?.findings.length ||
			findingPass?.ending?.status === "finished" ||
			findingPass?.coveredPaths?.length ||
			inspectionRow.inspectionPackageChanges?.rows.length,
	)
	if (!hasEvidence && !unsettledAttempt) {
		return "empty"
	}
	if ((!hasEvidence || inspectionRow.stopRequestedAt) && unsettledAttempt && !atDeadline) {
		return "pending"
	}

	const reportGaps = toInspectionGaps(inspectionRow, progress, gaps, Boolean(unsettledAttempt))

	// skip grading and every unsupported status change when evidence is incomplete
	const pinned = await loadPinnedInspection(inspectionId)
	const commit = withoutComparison ? null : await readInspectionCommitPages(pinned)
	const isPartialReport = Boolean(
		!commit ||
			reportGaps.length ||
			inspectionRow.reportGaps?.length ||
			inspectionRow.readReasons?.includes("incomplete"),
	)
	const findingReports = findingPass?.findings ?? []
	await applyStoppedTitles(inspectionId, findingReports, !!inspectionRow.stopRequestedAt)
	await compareInspectionFindings({
		inspectionId,
		isDurable: true,
		revision: inspectionRow.progressRevision,
		withoutComparison,
		interrupted,
		gaps: reportGaps,
		preserveUnjudged: isPartialReport,
		reports: findingReports,
		unfinishedSubjects: findingPass?.unfinishedSubjects,
		readLines: isPartialReport ? countPartialReadLines(inspectionRow, findingPass, commit?.snapshotFiles) : undefined,
		scopedReads: findingPass?.usage.policyVersion != null,
		applicableSubjects: findingPass?.applicableSubjects,
		snapshotFiles: commit?.snapshotFiles ?? new Map(),
		treePaths: new Set(commit?.treeEntries.map((file) => file.path)),
		recheckResults: progress?.rechecks?.results ?? {},
	})
	return "published"
}

/**
 * Sends one error event for an ended Inspection across retries, Stops and sweep recovery.
 */
export async function notifyInspectionEnding(inspectionId: string): Promise<void> {
	// read the actual charges from both payers
	const [inspectionRow] = await db
		.select(inspectionColumnsWithoutReadEvidence)
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	if (!inspectionRow || inspectionRow.terminalEventSent || inspectionRow.status === "running") {
		return
	}
	// Exclude expected limits from terminal alerts.
	const hasIntentionalLimit = inspectionRow.reportGaps?.some(
		(reportGap) => reportGap.reason === "budget" || reportGap.reason === "stopped",
	)
	const reason =
		inspectionRow.status === "failed"
			? (inspectionRow.failureReason ?? "error")
			: inspectionRow.reportGaps?.find(
					(reportGap) =>
						!["budget", "size", "stopped"].includes(reportGap.reason) &&
						!(hasIntentionalLimit && reportGap.reason === "subject"),
				)?.reason
	if (!reason) {
		return
	}

	// keep private identity out of exported fields
	const [notificationClaim] = await db
		.update(inspections)
		.set({ terminalEventSent: true })
		.where(and(eq(inspections.id, inspectionId), eq(inspections.terminalEventSent, false)))
		.returning({ id: inspections.id })
	if (notificationClaim) {
		captureInspectionEnding({
			reason,
			kind: inspectionRow.inspectionKind,
			dollars: Number(inspectionRow.cost) + inspectionRow.customerModelCents / 100,
		})
	}
}

/**
 * Chooses the report email's link once at the first delivery and reuses the existing list of accepted recipients.
 */
export async function releaseReportEmail(inspectionId: string): Promise<void> {
	// prefer an available episode only when delivery first becomes due
	const [episode] = await db
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(and(eq(podcastEpisodes.inspectionId, inspectionId), eq(podcastEpisodes.status, "published")))
	// Freeze the link choice before sending the first batch.
	await db
		.update(inspections)
		.set({ emailState: episode ? "episode" : "report", updatedAt: sql`${inspections.updatedAt}` })
		.where(and(eq(inspections.id, inspectionId), eq(inspections.emailState, "waiting")))
	// Serialize deliveries and mark them sent after the last eligible batch.
	await runWithJobLease({
		jobName: `inspection-email-${inspectionId}`,
		runTask: async (signal) => {
			const [deliveryRow] = await db
				.select({ emailState: inspections.emailState })
				.from(inspections)
				.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "succeeded")))
			if (!deliveryRow || deliveryRow.emailState === "sent" || deliveryRow.emailState === "waiting") {
				return
			}
			// send only while this worker owns the delivery.
			signal.throwIfAborted()
			await sendInspectionEmail(inspectionId)
			await db
				.update(inspections)
				.set({ emailState: "sent", updatedAt: sql`${inspections.updatedAt}` })
				.where(and(eq(inspections.id, inspectionId), inArray(inspections.emailState, ["report", "episode"])))
		},
	})
}

/**
 * Completes an interrupted Inspection without starting paid media.
 */
export async function recoverInterruptedInspection(
	inspectionId: string,
	reason: InspectionGap["reason"],
	atDeadline = false,
): Promise<boolean> {
	const publicationResult = await publishRecoveredInspection({
		inspectionId,
		gaps: [{ reason }],
		withoutComparison: true,
		atDeadline,
		interrupted: true,
	})
	if (publicationResult === "empty") {
		return false
	}
	// release the hold and deliver a recovered report without new media.
	if (publicationResult === "published") {
		// Respect a normal winner's recording and its pending episode link.
		const [publishedInspection] = await db
			.select({ key: inspectionSteps.stepKey })
			.from(inspectionSteps)
			.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, "interrupted-report")))
		if (!publishedInspection) {
			return true
		}
		// finish only a report whose winning transaction skipped recording.
		await notifyInspectionEnding(inspectionId)
		await writeInspectionStage({ inspectionId, stage: "done", reservedCents: 0, isDurable: true })
		await releaseReportEmail(inspectionId)
	}
	return true
}

/**
 * Retries durable delivery and cleans up expired media independently of report status.
 */
export async function maintainInspectionReports(signal: AbortSignal): Promise<void> {
	// keep draft work until it can no longer resume.
	for (const table of [inspectionSteps, inspectionReportedFindings]) {
		signal.throwIfAborted()
		await db
			.delete(table)
			.where(
				and(
					sql`${table.createdAt} < now() - interval '90 days'`,
					sql`exists (select 1 from ${inspections} where ${inspections.id} = ${table.inspectionId} and ${inspections.status} <> 'running')`,
				),
			)
	}

	// Prioritize missed delivery and abandoned media before checking repository sizes.
	await recoverReportDeliveries(signal)
	await settleBufferedInspectionSpeech(signal)
	signal.throwIfAborted()
	await checkPreviousSizePauses(signal)
}

async function recoverReportDeliveries(signal: AbortSignal): Promise<void> {
	// recover a missed delivery or a recording whose parent no longer runs.
	const recordingCutoffMs = Date.now() - INSPECTION_PODCAST_EPISODE_RECORDING_MS
	const staleBefore = new Date(recordingCutoffMs - INSPECTION_RECORDING_PAUSE_WAIT_MS - MAX_TOPIC_VIDEO_RENDER_MS)
	const staleMedia = sql<boolean>`(${pendingMediaCleanup}) or (${inspections.stage} in ('recording','rendering') and ${inspections.updatedAt}<${staleBefore.toISOString()}::timestamptz)`
	// Page by immutable identity so failed mail cannot starve later reports or renew stale recordings.
	let afterId: string | undefined
	const pageSize = 100
	while (!signal.aborted) {
		const pendingDeliveries: PendingReportDelivery[] = await db
			.select({
				id: inspections.id,
				emailState: inspections.emailState,
				isMediaStale: staleMedia,
			})
			.from(inspections)
			.leftJoin(podcastEpisodes, eq(podcastEpisodes.inspectionId, inspections.id))
			.where(
				and(
					afterId ? sql`${inspections.id} > ${afterId}` : undefined,
					sql`${inspections.status}='succeeded' and ${inspections.topicId} is not null`,
					sql`(${inspections.emailState} in ('waiting','report','episode') or ${inspections.stage} in ('recording','rendering') or (${pendingMediaCleanup}))`,
					sql`(${inspections.emailState} in ('report','episode') or
                (${inspections.emailState}='waiting' and (${podcastEpisodes.status} in ('published','failed') or coalesce(${inspections.findingsWrittenAt},${inspections.updatedAt})<${new Date(recordingCutoffMs).toISOString()}::timestamptz)) or
                (${staleMedia}))`,
				),
			)
			.orderBy(inspections.id)
			.limit(pageSize)
		for (const pendingDelivery of pendingDeliveries) {
			signal.throwIfAborted()
			await recoverReportDelivery(pendingDelivery, staleBefore)
		}
		// Visit each eligible row at most once during this sweep.
		if (pendingDeliveries.length < pageSize) {
			break
		}
		afterId = pendingDeliveries.at(-1)?.id
	}
}

type PendingReportDelivery = {
	id: string
	emailState: typeof inspections.$inferSelect.emailState
	isMediaStale: boolean
}

async function recoverReportDelivery(pendingDelivery: PendingReportDelivery, staleBefore: Date): Promise<void> {
	try {
		// release the first delivery choice once and settle abandoned media holds.
		if (pendingDelivery.isMediaStale) {
			await endFailedInspection({ inspectionId: pendingDelivery.id, failureReason: "reaped", staleBefore })
		}
		// retry released mail independently of stale media.
		if (pendingDelivery.emailState && pendingDelivery.emailState !== "sent") {
			await releaseReportEmail(pendingDelivery.id)
		}
	} catch (error) {
		reportError(error, "inspection", { step: "delivery" })
	}
}

// Revisit legacy size pauses even when the scheduler excludes paused repositories.
async function checkPreviousSizePauses(signal: AbortSignal): Promise<void> {
	const pausedTopics = await db
		.select({ topicId: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.pauseReason, "oversized"))
		.orderBy(inspectionRepositories.pausedAt)
		.limit(10)
	// check each repository independently.
	for (const { topicId } of pausedTopics) {
		signal.throwIfAborted()
		try {
			// check the current grant before clearing the pause.
			await checkInspectionRepositoryPause({ topicId, reader: await inspectionRepositoryReader(topicId) })
		} catch (error) {
			reportError(error, "inspection", { step: "pause" })
		}
	}
}

function toInspectionGaps(
	inspectionRow: InspectionWithoutReadEvidence,
	progress: Awaited<ReturnType<typeof readInspectionProgress>>,
	gaps: InspectionGap[],
	hasPendingAttempt: boolean,
): InspectionGap[] {
	const findingPass = progress?.pass
	// include only unfinished work in the coverage list
	const reportGaps: InspectionGap[] = [...gaps]
	if (hasPendingAttempt || inspectionRow.providerPause) {
		reportGaps.push({ reason: "provider" })
	}
	// distinguish Budget stops from interrupted subjects.
	const isBudgetExhausted = findingPass?.ending?.status === "stoppedAtBudget"
	if (isBudgetExhausted) {
		reportGaps.push({ reason: "budget" })
	} else if (inspectionRow.stopRequestedAt && !reportGaps.some((reportGap) => reportGap.reason === "stopped")) {
		reportGaps.push({ reason: "stopped" })
	}
	// Preserve independent scanner gaps.
	if (findingPass?.isStaticAnalysisIncomplete) {
		reportGaps.push({ reason: "static" })
	}
	// include only work that remains incomplete.
	if (findingPass?.unfinishedSubjects?.length) {
		reportGaps.push({ reason: "subject", items: findingPass.unfinishedSubjects })
	}
	// Record an incomplete architecture read even when comparison can proceed.
	if (progress?.architecture?.isArchitectureIncomplete && !isBudgetExhausted) {
		reportGaps.push({ reason: "architecture" })
	}
	// retain guidance and package omissions independently.
	if (progress?.isGuidanceIncomplete && !isBudgetExhausted) {
		reportGaps.push({ reason: "guidance" })
	}
	if (inspectionRow.inspectionPackageChanges?.incomplete) {
		reportGaps.push({ reason: "package" })
	}

	if (findingPass?.ending?.status !== "finished" && !reportGaps.length) {
		reportGaps.push({ reason: "subject" })
	}

	return reportGaps
}

async function applyStoppedTitles(
	inspectionId: string,
	findingReports: (Parameters<typeof stoppedInspectionTitle>[0] & { fingerprint: string; title?: string })[],
	isStopRequested: boolean,
): Promise<void> {
	if (!isStopRequested) {
		return
	}
	// Prefer titles committed before publication.
	const titleStep = await readInspectionStep<{ titles?: Record<string, string> }>(inspectionId, "findingTitles")
	for (const findingReport of findingReports) {
		findingReport.title = titleStep?.titles?.[findingReport.fingerprint] ?? stoppedInspectionTitle(findingReport)
	}
}
