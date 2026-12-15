// an Inspection's activities. each returns at once if its output is already stored: the commit on the row, the snapshot
// object, the pass ended on the checkpoint with its architecture read, a stored recheck result, findings_written_at,
// a field note that names the Inspection, a finding's title, and the email's sent rows. the finding ranks are asked
// for again on each attempt. the long ones run on the `inspections` queue, and the comparison, the field notes, the
// finding titles, the finding ranks, and the short writes on `inspection-writes`
import type { InspectionFindingCounts } from "@carlnotes/contracts/inspectionFindings"
import {
	type InspectionFailureReason,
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
import { chargeInspection } from "@carlnotes/pipeline/inspections/inspectionCost"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { preserveProviderCheckpoint } from "@carlnotes/pipeline/inspections/inspectionProviderRecovery"
import { markPartialRead, unchangedInspectionEvidence } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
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
import { sendInspectionEmail } from "@carlnotes/pipeline/inspections/sendInspectionEmail"
import { updateInspectionFieldNotes } from "@carlnotes/pipeline/inspections/updateInspectionFieldNotes"
import { writeInspectionFindingTitles } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { INSPECTION_SHORT_ATTEMPTS } from "@carlnotes/pipeline/stageTimeouts"
import { reportError } from "@carlnotes/server/monitoring"
import { Context } from "@temporalio/activity"
import { runWithHeartbeat } from "../activityHeartbeat"
import { storeSnapshotWithHeartbeat } from "../inspectionSnapshotStep"

// an activity's Inspection, and the cents its start reserved
export type InspectionActivityInput = { inspectionId: string; reservedCents: number }

/**
 * Pins the Inspection's commit, and returns whether it is pinned or ended by a pause the pin found.
 */
export async function pinInspectionCommitActivity(inspectionId: string): Promise<"pinned" | "paused"> {
	return (await pinInspectionCommit({ inspectionId })).status
}

/**
 * Writes the Inspection's stage with the reservation it holds.
 */
export async function writeInspectionStageActivity(
	input: InspectionActivityInput & { stage: InspectionStage },
): Promise<void> {
	await writeInspectionStage(input)
}

/**
 * Stores the pinned commit's snapshot, once for each commit and set of module paths. An archive past its limits fails
 * with no retry and the failure type `archiveTooLarge`, which the workflow fails the Inspection with.
 */
export async function storeInspectionSnapshotActivity(inspectionId: string): Promise<void> {
	// the pinned commit, and the snapshot written while the heartbeat beats
	const { topicId, repository, commitSha, modulePaths, inspectionKind } = await loadPinnedInspection(inspectionId)
	await storeSnapshotWithHeartbeat({ topicId, inspectionKind, repository, commitSha, modulePaths })
}

/**
 * Reads the context the finding pass is given, charges what Exa charged, and returns it unfenced.
 */
export async function readInspectionContextActivity({
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<InspectionContext> {
	const { repository, commitSha, ownerId, topicId } = await loadPinnedInspection(inspectionId)
	// Keep private repository references out of external page lookups and workflow history.
	if (repository.visibility !== "public") {
		return { releases: [], pages: [], costDollars: 0 }
	}
	const context = await readInspectionContext({
		reader: await inspectionRepositoryReader(topicId),
		repository,
		commitSha,
	})
	await chargeInspection({
		inspectionId,
		ownerId,
		reservedCents,
		isPlatformContext: true,
		dollars: context.costDollars,
	})
	return context
}

export { findInspectionFindingsActivity } from "../inspectionFindingActivity"

/**
 * Rechecks each stored finding that the pass did not report, skipping each result an earlier attempt stored.
 */
export async function recheckInspectionFindingsActivity({
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// the pinned commit, the Topic's stored findings, and the checkpoint the results go on
	const pinned = await loadPinnedInspection(inspectionId)
	const [{ snapshotFiles, treeEntries }, storedFindings] = await Promise.all([
		readInspectionCommit(pinned),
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
			// mark the read partial if the rechecks are not complete
			if (!(await hasCompleteRechecks(options))) {
				await markPartialRead(pinned)
			}
		}),
	)
}

/**
 * Writes the Inspection's findings by the comparison's table once, and returns the four counts.
 */
export async function compareInspectionFindingsActivity({
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<InspectionFindingCounts> {
	// counts already written return at once
	const writtenCounts = await readWrittenFindingCounts(inspectionId)
	if (writtenCounts) {
		return writtenCounts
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
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// the titles, then the charge of their call
	try {
		const { topicId, ownerId, inspectionKind } = await loadPinnedInspection(inspectionId)
		const { dollars } = await withInspectionCalls(inspectionId, "findingTitles", () =>
			writeInspectionFindingTitles({ topicId, inspectionKind }),
		)
		await chargeInspection({ inspectionId, ownerId, reservedCents, dollars })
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
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// the ranks, then the charge of their call
	try {
		const { topicId, ownerId, inspectionKind } = await loadPinnedInspection(inspectionId)
		const { dollars } = await withInspectionCalls(inspectionId, "findingRanks", () =>
			rankInspectionFindings({ topicId, inspectionKind }),
		)
		await chargeInspection({ inspectionId, ownerId, reservedCents, dollars })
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
 * Marks the Inspection succeeded once its podcast episode published, and stores its commit as the inspected one.
 */
export async function succeedInspectionActivity(inspectionId: string): Promise<void> {
	await succeedInspection(await loadPinnedInspection(inspectionId))
}

/**
 * Sends the inspection email to each recipient it has not reached. The last failed attempt is reported, because the
 * workflow goes on to the rendering stage without the email.
 */
export async function sendInspectionEmailActivity(inspectionId: string): Promise<void> {
	// the send, and a report of its last failed attempt
	try {
		await sendInspectionEmail(inspectionId)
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
 * Marks a running Inspection failed with its reason, keeping its stage, and releases its reservation.
 */
export async function failInspectionActivity({
	inspectionId,
	failureReason,
}: {
	inspectionId: string
	failureReason: InspectionFailureReason
}): Promise<void> {
	// on an error, pause the Inspection if a model call is unsettled, and keep its checkpoint if the provider paused it
	if (failureReason === "error") {
		await pauseUnsettledInspection(inspectionId)
		if (await preserveProviderCheckpoint(inspectionId)) {
			return
		}
	}
	// end the Inspection as failed
	await endFailedInspection({ inspectionId, failureReason })
}
