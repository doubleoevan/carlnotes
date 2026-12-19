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
import { loadSpendControlSettings } from "@carlnotes/db/dailySpendCutoffs"
import { inspectionGrant } from "@carlnotes/db/inspectionExecution"
import { pauseUnsettledInspection } from "@carlnotes/db/inspectionModelCalls"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import {
	compareInspectionFindings,
	readWrittenFindingCounts,
} from "@carlnotes/pipeline/inspections/compareInspectionFindings"
import { readInspectionCommitPages } from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { chargeInspection, readInspectionStep } from "@carlnotes/pipeline/inspections/inspectionCost"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { recordInspectionGap } from "@carlnotes/pipeline/inspections/inspectionProgress"
import { preserveProviderCheckpoint } from "@carlnotes/pipeline/inspections/inspectionProviderRecovery"
import {
	notifyInspectionEnding,
	publishRecoveredInspection,
	recoverInterruptedInspection,
	releaseReportEmail,
} from "@carlnotes/pipeline/inspections/inspectionPublication"
import { markPartialRead, unchangedInspectionEvidence } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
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
import { pinInspectionCommit } from "@carlnotes/pipeline/inspections/pinInspectionCommit"
import { rankInspectionFindings } from "@carlnotes/pipeline/inspections/rankInspectionFindings"
import { type InspectionContext, readInspectionContext } from "@carlnotes/pipeline/inspections/readInspectionContext"
import {
	hasCompleteRechecks,
	loadRecheckableInspectionFindings,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { updateInspectionFieldNotes } from "@carlnotes/pipeline/inspections/updateInspectionFieldNotes"
import {
	requestStoppedInspectionTitles,
	writeInspectionFindingTitles,
} from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { INSPECTION_SHORT_ATTEMPTS } from "@carlnotes/pipeline/stageTimeouts"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { countInspectionMetric } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import { Context } from "@temporalio/activity"
import { runWithHeartbeat } from "../activityHeartbeat"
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
	const { repository, commitSha, ownerId, topicId } = pinned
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
			charge: { inspectionId, ownerId, reservedCents },
		})
		const context =
			previousInspection && !previousInspection.reportGaps?.some((gap) => gap.reason === "context")
				? await readInspectionStep<InspectionContext>(previousInspection.id, "context")
				: undefined
		if (context) {
			await chargeInspection({
				inspectionId,
				ownerId,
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
		ownerId,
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
	revision,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// the pinned commit, the Topic's stored findings, and the checkpoint the results go on
	const pinned = await loadPinnedInspection(inspectionId)
	if (revision !== undefined && (pinned.progressRevision ?? 0) < revision) {
		throw new Error("Inspection progress unavailable")
	}
	const [{ snapshotFiles, treeEntries }, storedFindings] = await Promise.all([
		pinned.progressRevision != null
			? readInspectionCommitPages(pinned).then((commit) => {
					// require private evidence for every new recheck.
					if (!commit) {
						throw new Error("Missing private Inspection pages")
					}
					return commit
				})
			: readInspectionCommit(pinned),
		loadRecheckableInspectionFindings(pinned.topicId, pinned.inspectionKind),
	])
	const checkpointStore = toPinnedCheckpointStore(pinned, reservedCents)

	// the rechecks, heartbeating between calls
	const recheckOptions = {
		inspectionKind: pinned.inspectionKind,
		snapshotFiles,
		treeEntries,
		storedFindings,
		unchangedFiles: await unchangedInspectionEvidence(pinned),
	}
	await runWithHeartbeat((signal) =>
		withInspectionCalls(inspectionId, "recheck", async () => {
			const options = { ...recheckOptions, checkpointStore, signal, reservedCents }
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
					ownerId: pinned.ownerId,
					reservedCents,
					dollars: titleCostDollars,
					stepKey: "findingTitles",
					payload: { titles: Object.fromEntries(findingTitles) },
				})
			}
			// mark the read partial if the rechecks are not complete
			if (!(await hasCompleteRechecks(options))) {
				if (
					pinned.progressRevision != null &&
					(await checkpointStore.read())?.pass.ending?.status !== "stoppedAtBudget"
				) {
					await recordInspectionGap(inspectionId, { reason: "recheck" })
				}
				// preserve the existing baseline on an incomplete check.
				await markPartialRead(pinned)
			}
		}),
	)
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
		snapshotFiles,
		treePaths: new Set(treeEntries.map((treeEntry) => treeEntry.path)),
	})
}

/**
 * Writes the Inspection's field notes once. The last failed attempt is reported, because the workflow goes on to the
 * recording without the field notes.
 */
export async function updateInspectionFieldNotesActivity(input: InspectionActivityInput): Promise<void> {
	// the update, and a report of its last failed attempt
	try {
		if (input.isDurable && (await readInspectionStep(input.inspectionId, "fieldNotes"))) {
			return
		}
		await withInspectionCalls(input.inspectionId, "fieldNotes", () => updateInspectionFieldNotes(input))
	} catch (error) {
		// the attempts before the last are retried unreported
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "fieldNotes", inspectionId: input.inspectionId })
		}
		throw error
	}
}

/**
 * Titles the Topic's untitled findings, charging the call to the Inspection. The last failed attempt is reported,
 * because the workflow goes on to the recording with the findings untitled, and the next Inspection titles them.
 */
export async function writeInspectionFindingTitlesActivity({
	isDurable,
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// the titles, then the charge of their call
	try {
		if (isDurable && (await readInspectionStep(inspectionId, "findingTitles"))) {
			return
		}
		const { topicId, ownerId, inspectionKind } = await loadPinnedInspection(inspectionId)
		const { dollars } = await withInspectionCalls(inspectionId, "findingTitles", () =>
			writeInspectionFindingTitles({ topicId, inspectionKind }),
		)
		await chargeInspection({
			inspectionId,
			ownerId,
			reservedCents,
			dollars,
			stepKey: isDurable ? "findingTitles" : undefined,
		})
	} catch (error) {
		// the attempts before the last are retried unreported
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "findingTitles", inspectionId })
		}
		throw error
	}
}

/**
 * Ranks the Topic's open and reopened findings by severity, charging the call to the Inspection. The last failed
 * attempt is reported, because the workflow goes on to the recording with the findings in impact order.
 */
export async function rankInspectionFindingsActivity({
	isDurable,
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// the ranks, then the charge of their call
	try {
		if (isDurable && (await readInspectionStep(inspectionId, "findingRanks"))) {
			return
		}
		const { topicId, ownerId, inspectionKind } = await loadPinnedInspection(inspectionId)
		const { dollars } = await withInspectionCalls(inspectionId, "findingRanks", () =>
			rankInspectionFindings({ topicId, inspectionKind }),
		)
		await chargeInspection({
			inspectionId,
			ownerId,
			reservedCents,
			dollars,
			stepKey: isDurable ? "findingRanks" : undefined,
		})
	} catch (error) {
		// the attempts before the last are retried unreported
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "findingRanks", inspectionId })
		}
		throw error
	}
}

/**
 * Renews the recording's reservation, and returns whether an admin's recording pause is on.
 */
export async function askInspectionRecordingPauseActivity(inspectionId: string): Promise<boolean> {
	// Optional analyses may have paused the provider even when the workflow can continue.
	await pauseUnsettledInspection(inspectionId)
	await inspectionGrant(inspectionId)
	const { ownerId } = await loadPinnedInspection(inspectionId)
	await renewInspectionRecordingReservation({ inspectionId, ownerId })
	return (await loadSpendControlSettings()).isPodcastEpisodeRecordingPaused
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

/** Publishes private reports without comparing the prior read. */
export async function publishInspectionFallbackActivity(input: InspectionActivityInput): Promise<boolean> {
	const publicationOutcome = await limitFallbackPublications(() =>
		publishRecoveredInspection({
			...input,
			gaps: [...(input.gaps ?? []), { reason: "comparison" }],
			withoutComparison: true,
		}),
	)
	return publicationOutcome === "published"
}
