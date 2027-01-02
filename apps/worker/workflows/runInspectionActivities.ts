// an Inspection's activities. each returns at once if its output is already stored: the commit on the row, the snapshot
// object, the pass ended on the checkpoint with its architecture read, a stored recheck result, findings_written_at,
// a field note that names the Inspection, a finding's title, and the email's sent rows. the finding ranks are asked
// for again on each attempt. the long ones run on the `inspections` queue, and the comparison, the field notes, the
// finding titles, the finding ranks, and the short writes on `inspection-writes`
import type { InspectionFindingCounts } from "@carlnotes/contracts/inspectionFindings"
import {
	type InspectionFailureReason,
	type InspectionGap,
	type InspectionStage,
	performanceControlSubjects,
} from "@carlnotes/contracts/inspections"
import { pauseUnsettledInspection } from "@carlnotes/db/inspectionModelCalls"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import {
	compareInspectionFindings,
	readWrittenFindingCounts,
} from "@carlnotes/pipeline/inspections/compareInspectionFindings"
import { readInspectionCommitPages } from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { chargeInspection, readInspectionStep } from "@carlnotes/pipeline/inspections/inspectionCost"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { loadInspectionMediaBilledUserId } from "@carlnotes/pipeline/inspections/inspectionMediaAccess"
import { InspectionOutage } from "@carlnotes/pipeline/inspections/inspectionPassEnding"
import { recordInspectionGap } from "@carlnotes/pipeline/inspections/inspectionProgress"
import { preserveProviderCheckpoint } from "@carlnotes/pipeline/inspections/inspectionProviderRecovery"
import {
	notifyInspectionEnding,
	publishRecoveredInspection,
	recoverInterruptedInspection,
	releaseReportEmail,
} from "@carlnotes/pipeline/inspections/inspectionPublication"
import { loadInspectionFileChanges, markPartialRead } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import { loadRecheckCandidates } from "@carlnotes/pipeline/inspections/inspectionRecheckPages"
import { findInspectionResumeSource } from "@carlnotes/pipeline/inspections/inspectionResumeSource"
import {
	endFailedInspection,
	loadPinnedInspection,
	readInspectionCommit,
	readInspectionTopicVideoStatus,
	renewInspectionRecordingReservation,
	succeedInspection,
	toPinnedCheckpointStore,
	writeInspectionStage,
} from "@carlnotes/pipeline/inspections/inspectionStages"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { loadInspectionWithMissedChecks } from "@carlnotes/pipeline/inspections/missedInspectionChecks"
import { pinInspectionCommit } from "@carlnotes/pipeline/inspections/pinInspectionCommit"
import { type InspectionContext, readInspectionContext } from "@carlnotes/pipeline/inspections/readInspectionContext"
import {
	hasCompleteRechecks,
	hasUnverifiedEarlierFindings,
	type RecheckInspectionFindingsOptions,
	recheckInspectionFindings,
	toUnverifiedFindingIds,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { saveRepeatedQueries } from "@carlnotes/pipeline/inspections/saveRepeatedQueries"
import { addMissedDispatchFiles } from "@carlnotes/pipeline/inspections/workerDispatchRechecks"
import { requestStoppedInspectionTitles } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { isInspectionRecordingPaused } from "@carlnotes/pipeline/podcast/podcastMediaSettings"
import { INSPECTION_SHORT_ATTEMPTS } from "@carlnotes/pipeline/stageTimeouts"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { countInspectionMetric } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import { Context } from "@temporalio/activity"
import { runWithHeartbeat } from "../activityHeartbeat"
import { prepareInspectionRequests } from "../inspectionFindingActivity"
import { storeSnapshotWithHeartbeat } from "../inspectionSnapshotStep"

// how many comparisons run at once on this replica. fallback publications have a limit of their own.
// each activity holds a stored selection of up to about 0.35 GB. a fallback publication never waits behind a comparison
const COMPARISON_CONCURRENCY = 3
const FALLBACK_PUBLICATION_CONCURRENCY = 1
const limitComparisons = createConcurrencyLimiter(COMPARISON_CONCURRENCY)
const limitFallbackPublications = createConcurrencyLimiter(FALLBACK_PUBLICATION_CONCURRENCY)

// an activity's Inspection, and the cents its start reserved
export type InspectionActivityInput = {
	inspectionId: string
	reservedCents: number
	interim?: boolean
	isDurable?: boolean
	gaps?: InspectionGap[]
	revision?: number
	outageWaitMs?: number
}

/**
 * Pins the Inspection's commit, and returns whether it is pinned or ended by a pause the pin found.
 */
export async function pinInspectionCommitActivity(inspectionId: string): Promise<"pinned" | "paused"> {
	const { status } = await pinInspectionCommit({ inspectionId })
	// report an empty terminal read once, even if pinning returned a pause.
	if (status === "paused") {
		await notifyInspectionEnding(inspectionId)
	}
	return status
}

// Separate missing guidance from unfinished checks on earlier findings.
async function recordMissedChecks(
	options: RecheckInspectionFindingsOptions,
	pinned: Awaited<ReturnType<typeof loadPinnedInspection>>,
): Promise<void> {
	if (await hasCompleteRechecks(options)) {
		return
	}
	// Check both generations against their own results.
	const checkpoint = await options.checkpointStore.read()
	const missedCheckGaps: InspectionGap[] = []
	if (pinned.progressRevision != null && checkpoint) {
		if (hasUnverifiedEarlierFindings(options, checkpoint)) {
			missedCheckGaps.push({ reason: "earlierRecheck" })
		}
		// Retain current issues when an earlier finding could not be checked.
		if (checkpoint.isGuidanceIncomplete) {
			missedCheckGaps.push({ reason: "recheck" })
		}
	}
	// Record each gap before the mark. An older Inspection records none, and its read is dropped.
	for (const missedCheckGap of missedCheckGaps) {
		await recordInspectionGap(pinned.inspectionId, missedCheckGap)
	}
	await markPartialRead(pinned, missedCheckGaps)
}

/**
 * Writes the Inspection's stage with the reservation it holds.
 */
export async function writeInspectionStageActivity(
	input: InspectionActivityInput & { stage: InspectionStage },
): Promise<void> {
	// report the workflow timer total even if no further finding activity runs
	if (input.stage === "comparing" && input.outageWaitMs) {
		countInspectionMetric("outageWaitMs", input.outageWaitMs)
	}
	await writeInspectionStage(input)
}

/**
 * Stores the pinned snapshot with bounded recovery for an oversized archive.
 */
export async function storeInspectionSnapshotActivity(inspectionId: string): Promise<void> {
	// the pinned commit, and the snapshot written while the heartbeat beats
	const { topicId, repository, commitSha, modulePaths, inspectionKind } = await loadPinnedInspection(inspectionId)
	await storeSnapshotWithHeartbeat({ topicId, inspectionKind, repository, commitSha, modulePaths })
}

/**
 * Saves context and its charge together. Only the cost travels through new workflow histories.
 */
export async function readInspectionContextActivity({
	isDurable,
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<InspectionContext> {
	const pinned = await loadPinnedInspection(inspectionId)
	const { repository, commitSha, billedUserId, topicId } = pinned
	// Keep private repository references out of external page lookups and workflow history.
	if (repository.visibility !== "public") {
		return { releases: [], pages: [], costDollars: 0 }
	}
	// leave private page contents out of Temporal history.
	const storedInspectionContext = isDurable
		? await readInspectionStep<InspectionContext>(inspectionId, "context")
		: null
	if (storedInspectionContext) {
		return { releases: [], pages: [], costDollars: storedInspectionContext.costDollars }
	}
	// import a completed context step without a second paid lookup.
	if (isDurable) {
		const previousInspection = await findInspectionResumeSource({
			...pinned,
			charge: { inspectionId, billedUserId, reservedCents },
		})
		const context =
			previousInspection && !previousInspection.reportGaps?.some((gap) => gap.reason === "context")
				? await readInspectionStep<InspectionContext>(previousInspection.id, "context")
				: undefined
		if (context) {
			await chargeInspection({
				inspectionId,
				billedUserId,
				reservedCents,
				isPlatformContext: true,
				stepKey: "context",
				payload: context,
				dollars: 0,
			})
			return { releases: [], pages: [], costDollars: context.costDollars }
		}
	}
	let isContextIncomplete = false
	const context = await readInspectionContext({
		onGap: () => {
			isContextIncomplete = true
		},
		reader: await inspectionRepositoryReader(topicId),
		repository,
		commitSha,
	})
	await chargeInspection({
		inspectionId,
		billedUserId,
		reservedCents,
		isPlatformContext: true,
		...(isDurable
			? { stepKey: "context", payload: context, gap: isContextIncomplete ? { reason: "context" as const } : undefined }
			: {}),
		dollars: context.costDollars,
	})
	return isDurable ? { releases: [], pages: [], costDollars: context.costDollars } : context
}

export { findInspectionFindingsActivity } from "../inspectionFindingActivity"

/**
 * Rechecks each stored finding that the pass did not report, skipping each result an earlier attempt stored.
 */
export async function recheckInspectionFindingsActivity({
	inspectionId,
	outageWaitMs,
	revision,
	reservedCents,
}: InspectionActivityInput): Promise<undefined | "outage"> {
	// the pinned commit, the Topic's stored findings, and the checkpoint the results go on
	const pinned = await loadPinnedInspection(inspectionId)
	if (revision !== undefined && (pinned.progressRevision ?? 0) < revision) {
		throw new Error("Inspection progress unavailable")
	}
	const { snapshotFiles, treeEntries } = await (pinned.progressRevision != null
		? readInspectionCommitPages(pinned).then((commit) => {
				// require private evidence for every new recheck.
				if (!commit) {
					throw new Error("Missing private Inspection pages")
				}
				return commit
			})
		: readInspectionCommit(pinned))
	const checkpointStore = toPinnedCheckpointStore(pinned, reservedCents)
	await prepareInspectionRequests({ inspectionId, isDurable: pinned.progressRevision != null, outageWaitMs })

	// what changed since the last read, and the Inspection of that read if it missed checks
	const fileChanges = await loadInspectionFileChanges(pinned)
	const lastInspection = fileChanges && (await loadInspectionWithMissedChecks(pinned.topicId))

	// the rechecks, heartbeating between calls
	const recheckOptions = {
		readProofMetadata: async (paths: string[]) =>
			(await inspectionRepositoryReader(pinned.topicId)).readFiles(pinned.repository, pinned.commitSha, paths),
		pinnedInspection: pinned,
		repository: pinned.repository,
		inspectionKind: pinned.inspectionKind,
		snapshotFiles,
		treeEntries,
		fileChanges,
	}
	return runWithHeartbeat((signal) =>
		withInspectionCalls(inspectionId, "recheck", async () => {
			// Match the entire checkpoint before starting any paged verification.
			const checkpoint = await checkpointStore.read()
			if (!checkpoint?.architecture) {
				throw Error("Missing inspection evidence")
			}
			const candidates = await loadRecheckCandidates({
				topicId: pinned.topicId,
				inspectionKind: pinned.inspectionKind,
				reports: checkpoint.pass.findings,
				changedPaths: fileChanges?.changedPaths,
				includeDismissed: true,
				signal,
			})
			// Include dismissed queries only when identifying repeated reports.
			const storedFindings = candidates.filter(({ status }) => status !== "dismissed")
			const options = {
				...recheckOptions,
				unverifiedFindingIds:
					lastInspection &&
					toUnverifiedFindingIds({ inspectionKind: pinned.inspectionKind, storedFindings }, lastInspection.checkpoint),
				storedFindings,
				checkpointStore,
				signal,
				reservedCents,
				chargedDollars: Number(pinned.cost),
			}
			// Read the checkpoint again after these steps can add dispatch paths or repeated queries.
			if (lastInspection) {
				await addMissedDispatchFiles(options, lastInspection)
			}
			await saveRepeatedQueries({ ...options, storedFindings: candidates })
			await recheckInspectionFindings(options)
			await prepareInspectionGuidance(options)
			// Reuse the title route and claim its normal step before publishing a stopped read.
			if (pinned.stopRequestedAt && !(await readInspectionStep(inspectionId, "findingTitles"))) {
				const findingReports = (await checkpointStore.read())?.pass.findings ?? []
				const { titles: findingTitles, dollars: titleCostDollars } = await withInspectionCalls(
					inspectionId,
					"findingTitles",
					() => requestStoppedInspectionTitles(pinned.inspectionKind, findingReports),
				)
				await chargeInspection({
					inspectionId,
					billedUserId: pinned.billedUserId,
					reservedCents,
					dollars: titleCostDollars,
					stepKey: "findingTitles",
					payload: { titles: Object.fromEntries(findingTitles) },
				})
			}
			await recordMissedChecks(options, pinned)
			return undefined
		}),
	)
		.catch((error) => {
			// Preserve paid sibling results while the workflow waits for the unavailable route.
			const failures = error instanceof AggregateError ? error.errors : [error]
			if (failures.some((failure) => failure instanceof InspectionOutage)) {
				return "outage" as const
			}
			throw error
		})
		.finally(() => checkpointStore.flush?.())
}

/**
 * Writes the Inspection's findings by the comparison's table once, and returns the four counts.
 */
export async function compareInspectionFindingsActivity(
	input: InspectionActivityInput,
): Promise<InspectionFindingCounts | "published" | null> {
	return limitComparisons(() => compareInspectionFindingsOnce(input))
}

// the comparison holds the stored selection while the comparison runs
async function compareInspectionFindingsOnce({
	isDurable,
	gaps,
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<InspectionFindingCounts | "published" | null> {
	// counts already written return at once
	if (isDurable) {
		const outcome = await publishRecoveredInspection({ inspectionId, gaps })
		if (outcome !== "published") {
			throw new Error("Inspection publication pending")
		}
	}
	// return the committed counts after a lost response.
	const writtenCounts = await readWrittenFindingCounts(inspectionId)
	if (writtenCounts) {
		return writtenCounts
	}
	if (isDurable) {
		return "published"
	}

	// the pass's reports and the rechecks' results from the checkpoint, over the pinned commit
	const pinned = await loadPinnedInspection(inspectionId)
	const [checkpoint, { snapshotFiles, treeEntries }] = await Promise.all([
		toPinnedCheckpointStore(pinned, reservedCents).read(),
		readInspectionCommit(pinned),
	])
	if (!checkpoint) {
		throw new Error(`inspection ${inspectionId} has no checkpoint to compare`)
	}
	// keep partial reads from advancing the baseline
	if (pinned.hasReadEvidence && checkpoint.pass.ending?.status === "partial") {
		await markPartialRead(pinned)
	}
	return compareInspectionFindings({
		inspectionId,
		reports: checkpoint.pass.findings,
		unfinishedSubjects:
			checkpoint.pass.unfinishedSubjects ??
			(checkpoint.pass.ending?.status === "finished" ? [] : [...performanceControlSubjects]),
		recheckResults: checkpoint.rechecks?.results ?? {},
		securityProofUpdates: checkpoint.securityProofUpdates,
		repeatedQueries: checkpoint.repeatedQueries,
		snapshotFiles,
		treePaths: new Set(treeEntries.map((treeEntry) => treeEntry.path)),
	})
}

/**
 * Checks the recording pause and renews the reservation for a final recording.
 */
export async function askInspectionRecordingPauseActivity(inspectionId: string, interim = false): Promise<boolean> {
	// Keep the full read reservation while a provider is down.
	const billedUserId = await loadInspectionMediaBilledUserId(inspectionId)
	if (!billedUserId) {
		throw new Error("Inspection recording is no longer authorized")
	}
	// Renew the recording allowance only after the read ends.
	if (!interim) {
		await pauseUnsettledInspection(inspectionId)
		await renewInspectionRecordingReservation({ inspectionId, billedUserId })
	}
	return isInspectionRecordingPaused()
}

/**
 * Confirms report publication before recording. Older workflows still finalize after the episode.
 */
export async function succeedInspectionActivity(inspectionId: string): Promise<void> {
	const pin = await loadPinnedInspection(inspectionId)
	if (pin.progressRevision != null) {
		await notifyInspectionEnding(inspectionId)
	} else {
		await succeedInspection(pin)
	}
}

/**
 * Sends the inspection email to each recipient it has not reached. The last failed attempt is reported, because the
 * workflow goes on to the rendering stage without the email.
 */
export async function sendInspectionEmailActivity(inspectionId: string): Promise<void> {
	// the send, and a report of its last failed attempt
	try {
		await releaseReportEmail(inspectionId)
	} catch (error) {
		// the attempts before the last are retried unreported
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "email", inspectionId })
		}
		throw error
	}
}

/**
 * Returns the status of the topic video of the Inspection's podcast episode, or null while it has none.
 */
export function readInspectionTopicVideoStatusActivity(
	inspectionId: string,
): ReturnType<typeof readInspectionTopicVideoStatus> {
	return readInspectionTopicVideoStatus(inspectionId)
}

/**
 * Recovers paid work before deciding whether an interrupted Inspection can fail.
 */
export async function failInspectionActivity({
	isDurable,
	inspectionId,
	failureReason,
}: {
	inspectionId: string
	failureReason: InspectionFailureReason
	isDurable?: boolean
}): Promise<void> {
	if (
		isDurable &&
		(await recoverInterruptedInspection(inspectionId, failureReason === "stopped" ? "stopped" : "error"))
	) {
		return
	}
	// on an error, pause the Inspection if a model call is unsettled, and keep its checkpoint if the provider paused it
	if (failureReason === "error") {
		await pauseUnsettledInspection(inspectionId)
		if (await preserveProviderCheckpoint(inspectionId)) {
			return
		}
	}
	// end the Inspection as failed
	await endFailedInspection({ inspectionId, failureReason })
	if (isDurable) {
		await notifyInspectionEnding(inspectionId)
	}
}

/**
 * Publishes accepted Inspection Findings when comparison is unavailable.
 */
export async function publishInspectionFallbackActivity(input: InspectionActivityInput): Promise<boolean> {
	if (input.interim) {
		await preserveProviderCheckpoint(input.inspectionId, true).catch(() => false)
	}
	const publicationOutcome = await limitFallbackPublications(() =>
		publishRecoveredInspection({
			...input,
			gaps: [...(input.gaps ?? []), { reason: input.interim ? "provider" : "comparison" }],
			withoutComparison: true,
		}),
	)
	return publicationOutcome === "published"
}

export {
	rankInspectionFindingsActivity,
	updateInspectionFieldNotesActivity,
	writeInspectionFindingTitlesActivity,
} from "./inspectionEnrichmentActivities"
