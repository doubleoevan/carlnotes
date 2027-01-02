// Publish the report and release mail before the final recording.
import type { InspectionStage } from "@carlnotes/contracts/inspections"
import {
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_TASK_QUEUE,
	INSPECTION_TOPIC_VIDEO_SETTLED,
	type InspectionPodcastEpisodeResult,
	type InspectionPodcastEpisodeWorkflowInput,
	type InspectionWorkflowInput,
	STOP_INSPECTION_FINDING_PASS,
	toInspectionPodcastEpisodeWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import {
	INSPECTION_FINDING_ATTEMPTS,
	INSPECTION_PODCAST_EPISODE_RECORDING_MS,
	INSPECTION_RECORDING_PAUSE_ASK_MS,
	INSPECTION_RECORDING_PAUSE_WAIT_MS,
	MAX_TOPIC_VIDEO_RENDER_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import {
	ApplicationFailure,
	CancellationScope,
	condition,
	defineSignal,
	executeChild,
	patched,
	proxyActivities,
	setHandler,
	sleep,
} from "@temporalio/workflow"
import { type InterimMedia, retryDuringOutage } from "./inspectionOutage"
import {
	askInspectionRecordingPauseActivity,
	attemptInspectionActivity,
	compareInspectionFindingsActivity,
	failInspectionActivity,
	INSPECTION_FINDING_ACTIVITY_OPTIONS,
	inspectionEnrichmentActivities,
	pinInspectionCommitActivity,
	publishInspectionFallbackActivity,
	readInspectionContextActivity,
	readInspectionTopicVideoStatusActivity,
	recheckInspectionFindingsActivity,
	sendInspectionEmailActivity,
	storeInspectionSnapshotActivity,
	succeedInspectionActivity,
	writeInspectionStageActivity,
} from "./inspectionWorkflowActivities"
import { runLegacyInspection, toInspectionFailureReason, waitForTopicVideo } from "./legacyInspectionWorkflow"
import type * as activities from "./runInspectionActivities"
import type { findInspectionFindingsActivity as findActivity, InspectionActivityInput } from "./runInspectionActivities"
import { runThroughShutdowns } from "./shutdownReschedule"

// the podcast episode's recording runs as a child on this queue and a read preview takes a slot of the queue.
// one bundle holds the Inspection, recording and read preview workflows
export { previewInspectionReadWorkflow } from "./previewInspectionRead"
export { recordInspectionPodcastEpisodeWorkflow } from "./recordInspectionPodcastEpisode"

/**
 * Publishes the report before recording. Replays the original commands for Inspections already in progress.
 */
export async function runInspectionWorkflow(input: InspectionWorkflowInput): Promise<void> {
	// preserve every command of a workflow already under way
	if (input.scopedReads && patched("inspection-scoped-reads")) {
		let isFindingPassStopped = false
		setHandler(defineSignal(STOP_INSPECTION_FINDING_PASS), () => {
			isFindingPassStopped = true
		})
		return runDurableInspection(input, () => isFindingPassStopped)
	}
	// Replay previous histories without installing a new handler.
	if (patched("inspection-partial-reports")) {
		return runDurableInspection(input)
	}
	return runLegacyInspection(input)
}

// wait durably and resume a pending real step when the route has no free probe
async function runInspectionFindingPass(
	input: InspectionActivityInput,
	media: InterimMedia,
	context: Parameters<typeof findActivity>[0]["context"],
	isStopRequested?: () => boolean,
): ReturnType<typeof findActivity> {
	// Keep the original activity shape for histories that began before file notes.
	const useFileNotes = patched("inspection-file-notes")
	return retryDuringOutage(
		input,
		media,
		isStopRequested,
		() =>
			runThroughShutdowns(INSPECTION_FINDING_ATTEMPTS, (attemptsLeft) => {
				const { findInspectionFindingsActivity } = proxyActivities<typeof activities>({
					...INSPECTION_FINDING_ACTIVITY_OPTIONS,
					retry: { maximumAttempts: attemptsLeft },
				})
				return findInspectionFindingsActivity({ ...input, context, ...(useFileNotes ? { useFileNotes } : {}) })
			}),
		(attempt) => typeof attempt !== "string" && attempt.ending === "outage",
		(attempt) => (typeof attempt === "string" ? 0 : attempt.remainingDollars),
	)
}

function isLegacyOutage(ending?: string): boolean {
	return ending === "outage" && !patched("inspection-interim-report")
}

function outageReason(isStopRequested?: () => boolean): "stopped" | "outage" {
	return isStopRequested?.() ? "stopped" : "outage"
}
// Retain the paid results when a later verification has to wait for provider access.
async function recheckWithRecovery(
	input: InspectionActivityInput,
	media: InterimMedia,
	isStopRequested?: () => boolean,
): Promise<boolean> {
	const recheckResult = await attemptInspectionActivity(
		() =>
			retryDuringOutage(
				input,
				media,
				isStopRequested,
				() => recheckInspectionFindingsActivity(input),
				(result) => result === "outage",
			),
		null,
	)
	// Keep the pass even if verification exhausted its attempts.
	if (recheckResult === "outage") {
		input.gaps?.push({ reason: outageReason(isStopRequested) })
	}
	if (recheckResult === null || recheckResult === "outage") {
		input.gaps?.push({ reason: "recheck" })
	}
	return recheckResult === "outage"
}

// Finish the report before any optional model work or recording
async function runDurableInspection(
	{ inspectionId, reservedCents, useEnrichmentQueue, useRecordingQueues }: InspectionWorkflowInput,
	isStopRequested?: () => boolean,
): Promise<void> {
	const { updateInspectionFieldNotesActivity, writeInspectionFindingTitlesActivity, rankInspectionFindingsActivity } =
		inspectionEnrichmentActivities(useEnrichmentQueue)
	const input: InspectionActivityInput = { inspectionId, reservedCents, isDurable: true, gaps: [] }
	const writeStage = (inspectionStage: InspectionStage): Promise<void> =>
		writeInspectionStageActivity({ ...input, stage: inspectionStage })
	try {
		// pin and prepare the bounded repository selection
		await writeStage("pinning")
		if ((await pinInspectionCommitActivity(inspectionId)) === "paused") {
			return
		}
		// Acquire the snapshot before reading optional context.
		await writeStage("snapshotting")
		await storeInspectionSnapshotActivity(inspectionId)
		await writeStage("reading")
		const context = await attemptInspectionActivity(() => readInspectionContextActivity(input), null)
		if (!context) {
			input.gaps?.push({ reason: "context" })
		}

		// carry only the committed revision through workflow history
		await writeStage("finding")
		const media: InterimMedia = { useRecordingQueues }
		const findingPassResult = await attemptInspectionActivity(
			() =>
				runInspectionFindingPass(input, media, context ?? { releases: [], pages: [], costDollars: 0 }, isStopRequested),
			null,
		)
		const passEnding = typeof findingPassResult === "string" ? findingPassResult : findingPassResult?.ending
		if (!findingPassResult) {
			input.gaps?.push({ reason: "error" })
		}
		// mark the part of this pass that exhausted its wait.
		if (passEnding === "outage") {
			input.gaps?.push({ reason: outageReason(isStopRequested) })
		}
		if (findingPassResult && typeof findingPassResult !== "string") {
			input.revision = findingPassResult.revision
		}

		// retain accepted issues on a failed recheck or comparison
		await writeStage("comparing")
		let hasEndedDuringOutage = passEnding === "outage"
		if (!hasEndedDuringOutage && findingPassResult) {
			hasEndedDuringOutage = await recheckWithRecovery(input, media, isStopRequested)
		}
		// Finish interim publication before replacing it, independently of the retry timer.
		await media.publication
		// Publish the available results before any optional work.
		const comparisonResult = await attemptInspectionActivity(() => compareInspectionFindingsActivity(input), null)
		if (!comparisonResult && !(await publishInspectionFallbackActivity(input))) {
			// Temporal ends the workflow only for its own failures, and repeats the step after any other error.
			throw ApplicationFailure.nonRetryable("Inspection has no reportable evidence")
		}
		await succeedInspectionActivity(inspectionId)
		await writeStage("recording")

		// Preserve the old terminal sequence while replaying older workflows.
		if (isLegacyOutage(passEnding)) {
			await attemptInspectionActivity(() => sendInspectionEmailActivity(inspectionId), undefined)
			await writeStage("done")
			return
		}
		// Release one report before enrichment and preserve the old sequence on replay.
		const hasAttemptedReportEmail = await sendPublishedReport(inspectionId)
		// keep enrichment failures independent of each other.
		await attemptInspectionActivity(() => updateInspectionFieldNotesActivity(input), undefined)
		await attemptInspectionActivity(() => writeInspectionFindingTitlesActivity(input), undefined)
		await attemptInspectionActivity(() => rankInspectionFindingsActivity(input), undefined)
		// Serialize replacement media without delaying the report or the automatic retry.
		await finishInspectionRecording(inspectionId, writeStage, hasAttemptedReportEmail, media, hasEndedDuringOutage)
	} catch (error) {
		await CancellationScope.nonCancellable(() =>
			failInspectionActivity({ inspectionId, isDurable: true, failureReason: toInspectionFailureReason(error) }),
		)
		throw error
	}
}

function recordingInput(
	inspectionId: string,
	replaceInterim: boolean,
	hasEndedDuringOutage: boolean,
): InspectionPodcastEpisodeWorkflowInput {
	if (replaceInterim) {
		return { inspectionId, replaceInterim: true, fromStoredReport: true }
	}
	return hasEndedDuringOutage ? { inspectionId, fromStoredReport: true } : { inspectionId }
}
// Keep the interim recording playable until the replacement can start.
async function finishInspectionRecording(
	inspectionId: string,
	writeStage: (inspectionStage: InspectionStage) => Promise<void>,
	hasAttemptedReportEmail: boolean,
	media: InterimMedia,
	hasEndedDuringOutage: boolean,
): Promise<void> {
	const interim = await media.recording
	const shouldWriteFinalScript = patched("inspection-written-final")
	if (!shouldWriteFinalScript && interim && hasEndedDuringOutage) {
		return writeStage("done")
	}
	const replaceInterim = !!media.recording
	// Register before the child starts so a fast render cannot race the waiter.
	const settledTopicVideoEpisodeIds = new Set<string>()
	const usesTopicVideoSignal = patched("inspection-film-signal")
	if (usesTopicVideoSignal) {
		setHandler(defineSignal<[string]>(INSPECTION_TOPIC_VIDEO_SETTLED), (id) => {
			settledTopicVideoEpisodeIds.add(id)
		})
	}
	// Preserve the original mail order on replay.
	const sendReport = (): Promise<void> =>
		attemptInspectionActivity(() => sendInspectionEmailActivity(inspectionId), undefined)
	let isRecordingPaused = await attemptInspectionActivity(() => askInspectionRecordingPauseActivity(inspectionId), null)
	const shouldSendBeforeRecording = isRecordingPaused !== false
	if (!hasAttemptedReportEmail && shouldSendBeforeRecording) {
		await sendReport()
	}
	// leave a paused recording time to resume after the email has gone out
	let recordingPauseMs = 0
	while (isRecordingPaused && recordingPauseMs < INSPECTION_RECORDING_PAUSE_WAIT_MS) {
		await sleep(INSPECTION_RECORDING_PAUSE_ASK_MS)
		recordingPauseMs += INSPECTION_RECORDING_PAUSE_ASK_MS
		isRecordingPaused = await attemptInspectionActivity(() => askInspectionRecordingPauseActivity(inspectionId), null)
	}

	// Apply the recording deadline to the child workflow.
	const episodeResult =
		isRecordingPaused === false
			? await attemptInspectionActivity(
					() =>
						executeChild<(input: InspectionPodcastEpisodeWorkflowInput) => Promise<InspectionPodcastEpisodeResult>>(
							INSPECTION_PODCAST_EPISODE_WORKFLOW,
							{
								workflowId: toInspectionPodcastEpisodeWorkflowId(inspectionId),
								taskQueue: INSPECTION_TASK_QUEUE,
								workflowExecutionTimeout: INSPECTION_PODCAST_EPISODE_RECORDING_MS,
								// Pin the published findings while the child decides how to write them.
								args: [
									{
										...recordingInput(inspectionId, replaceInterim, hasEndedDuringOutage),
										...(media.useRecordingQueues ? { useRecordingQueues: true } : {}),
									},
								],
							},
						),
					null,
				)
			: null
	if (!hasAttemptedReportEmail && !shouldSendBeforeRecording) {
		await sendReport()
	}
	// Wait for this recording’s topic video.
	await writeStage("rendering")
	if (episodeResult?.isTopicVideoStarted) {
		await attemptInspectionActivity(async () => {
			if (!usesTopicVideoSignal) {
				return waitForTopicVideo(inspectionId)
			}
			// Check the edition before accepting a ready row from the interim topic video.
			const state = await readInspectionTopicVideoStatusActivity(inspectionId)
			if (replaceInterim || state === "rendering" || !state) {
				await condition(
					() => settledTopicVideoEpisodeIds.has(episodeResult.podcastEpisodeId),
					MAX_TOPIC_VIDEO_RENDER_MS,
				)
			}
		}, undefined)
	}
	await writeStage("done")
}

// Send the report as soon as comparison commits on new histories.
async function sendPublishedReport(inspectionId: string): Promise<boolean> {
	if (!patched("inspection-early-report-mail")) {
		return false
	}
	await attemptInspectionActivity(() => sendInspectionEmailActivity(inspectionId), undefined)
	return true
}
