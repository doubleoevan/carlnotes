// Replay the original Inspection commands for histories that predate report publication.
import type { InspectionFailureReason, InspectionStage } from "@carlnotes/contracts/inspections"
import {
	ARCHIVE_TOO_LARGE_FAILURE_TYPE,
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_TASK_QUEUE,
	type InspectionPodcastEpisodeResult,
	type InspectionPodcastEpisodeWorkflowInput,
	type InspectionWorkflowInput,
	toInspectionPodcastEpisodeWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { toActivityApplicationFailure } from "@carlnotes/contracts/scanFailure"
import {
	INSPECTION_FINDING_ATTEMPTS,
	INSPECTION_RECORDING_PAUSE_ASK_MS,
	INSPECTION_RECORDING_PAUSE_WAIT_MS,
	INSPECTION_RENDERING_POLL_MS,
	MAX_TOPIC_VIDEO_RENDER_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import { CancellationScope, executeChild, isCancellation, patched, proxyActivities, sleep } from "@temporalio/workflow"
import {
	askInspectionRecordingPauseActivity,
	compareInspectionFindingsActivity,
	failInspectionActivity,
	INSPECTION_FINDING_ACTIVITY_OPTIONS,
	pinInspectionCommitActivity,
	rankInspectionFindingsActivity,
	readInspectionContextActivity,
	readInspectionTopicVideoStatusActivity,
	recheckInspectionFindingsActivity,
	sendInspectionEmailActivity,
	storeInspectionSnapshotActivity,
	succeedInspectionActivity,
	updateInspectionFieldNotesActivity,
	writeInspectionFindingTitlesActivity,
	writeInspectionStageActivity,
} from "./inspectionWorkflowActivities"
import type * as activities from "./runInspectionActivities"
import { runThroughShutdowns } from "./shutdownReschedule"

// Keep Temporal patch names stable for replay.
const FIELD_NOTES_PATCH = "inspection-field-notes"
const FINDING_TITLES_PATCH = "inspection-finding-titles"
const FINDING_RANKS_PATCH = "inspection-finding-ranks"

/**
 * Replays the original Inspection commands for earlier workflow histories.
 */
export async function runLegacyInspection({ inspectionId, reservedCents }: InspectionWorkflowInput): Promise<void> {
	// Pass the active reservation to every stage.
	const activityInput = { inspectionId, reservedCents }
	const enterStage = (stage: InspectionStage): Promise<void> =>
		writeInspectionStageActivity({ ...activityInput, stage })
	try {
		// Stop at the pin if the repository has been paused.
		await enterStage("pinning")
		if ((await pinInspectionCommitActivity(inspectionId)) === "paused") {
			return
		}

		// Load the snapshot and context before finding issues.
		await enterStage("snapshotting")
		await storeInspectionSnapshotActivity(inspectionId)
		await enterStage("reading")
		const context = await readInspectionContextActivity(activityInput)

		// Resume finding from the last committed step.
		await enterStage("finding")
		await runThroughShutdowns(INSPECTION_FINDING_ATTEMPTS, (attemptsLeft) => {
			const { findInspectionFindingsActivity } = proxyActivities<typeof activities>({
				...INSPECTION_FINDING_ACTIVITY_OPTIONS,
				retry: { maximumAttempts: attemptsLeft },
			})
			return findInspectionFindingsActivity({ ...activityInput, context })
		})

		// Compare only after the earlier issues have been rechecked.
		await enterStage("comparing")
		await recheckInspectionFindingsActivity(activityInput)
		await compareInspectionFindingsActivity(activityInput)

		// Preserve the optional field-note command on compatible histories.
		if (patched(FIELD_NOTES_PATCH)) {
			await updateInspectionFieldNotesActivity(activityInput).catch(() => undefined)
		}

		// Allow publication if a title cannot be written.
		if (patched(FINDING_TITLES_PATCH)) {
			await writeInspectionFindingTitlesActivity(activityInput).catch(() => undefined)
		}

		// Preserve impact order if ranking fails.
		if (patched(FINDING_RANKS_PATCH)) {
			await rankInspectionFindingsActivity(activityInput).catch(() => undefined)
		}

		// Wait for the recording pause to clear.
		await enterStage("recording")
		if (!(await waitOutRecordingPause(inspectionId))) {
			await failInspectionActivity({ inspectionId, failureReason: "recordingPaused" })
			return
		}
		const recording = await executeChild<
			(input: InspectionPodcastEpisodeWorkflowInput) => Promise<InspectionPodcastEpisodeResult>
		>(INSPECTION_PODCAST_EPISODE_WORKFLOW, {
			workflowId: toInspectionPodcastEpisodeWorkflowId(inspectionId),
			taskQueue: INSPECTION_TASK_QUEUE,
			args: [{ inspectionId }],
		})

		// Release the report when the episode publishes.
		await succeedInspectionActivity(inspectionId)
		await sendInspectionEmailActivity(inspectionId).catch(() => undefined)

		// Keep the reservation until the film finishes.
		await enterStage("rendering")
		if (recording.isTopicVideoStarted) {
			await waitForTopicVideo(inspectionId)
		}
		await enterStage("done")
	} catch (error) {
		// Persist a failure even after cancellation.
		await CancellationScope.nonCancellable(() =>
			failInspectionActivity({ inspectionId, failureReason: toInspectionFailureReason(error) }),
		)
		throw error
	}
}

// Renew the hold every 15 minutes during an administrative pause.
async function waitOutRecordingPause(inspectionId: string): Promise<boolean> {
	let waitedMs = 0
	while (await askInspectionRecordingPauseActivity(inspectionId)) {
		// End the wait after a day.
		if (waitedMs >= INSPECTION_RECORDING_PAUSE_WAIT_MS) {
			return false
		}
		await sleep(INSPECTION_RECORDING_PAUSE_ASK_MS)
		waitedMs += INSPECTION_RECORDING_PAUSE_ASK_MS
	}
	return true
}

/**
 * Polls the topic video on histories that predate the completion signal.
 */
export async function waitForTopicVideo(inspectionId: string): Promise<void> {
	for (let waitedMs = 0; waitedMs < MAX_TOPIC_VIDEO_RENDER_MS; waitedMs += INSPECTION_RENDERING_POLL_MS) {
		// Stop polling after deletion or a terminal render.
		const topicVideoStatus = await readInspectionTopicVideoStatusActivity(inspectionId)
		if (topicVideoStatus === "ready" || topicVideoStatus === "failed" || topicVideoStatus === "podcastEpisodeDeleted") {
			return
		}
		await sleep(INSPECTION_RENDERING_POLL_MS)
	}
}

/**
 * Maps a workflow failure to its stored Inspection reason.
 */
export function toInspectionFailureReason(error: unknown): InspectionFailureReason {
	if (isCancellation(error)) {
		return "stopped"
	}
	const isArchiveTooLarge = toActivityApplicationFailure(error)?.type === ARCHIVE_TOO_LARGE_FAILURE_TYPE
	return isArchiveTooLarge ? "archiveTooLarge" : "error"
}
