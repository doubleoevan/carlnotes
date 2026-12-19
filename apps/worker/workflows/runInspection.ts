// an Inspection's workflow: the pin, the snapshot, the context, the finding pass with its architecture read, the
// rechecks, the comparison, the field notes, the finding titles, and the finding ranks, then the podcast episode's
// recording as a child, the success, the email, and the wait for the topic video. each stage is written to the row
// before it runs, and a failed Inspection keeps the last stage it reached. its name must not change, because a workflow
// under way replays it by name
import type { InspectionFailureReason, InspectionStage } from "@carlnotes/contracts/inspections"
import {
	ARCHIVE_TOO_LARGE_FAILURE_TYPE,
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_TASK_QUEUE,
	INSPECTION_WRITE_TASK_QUEUE,
	type InspectionPodcastEpisodeResult,
	type InspectionPodcastEpisodeWorkflowInput,
	type InspectionWorkflowInput,
	STOP_INSPECTION_FINDING_PASS,
	toInspectionPodcastEpisodeWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { toActivityApplicationFailure } from "@carlnotes/contracts/scanFailure"
import {
	HEARTBEAT_TIMEOUT_MS,
	INSPECTION_COMPARE_TIMEOUT_MS,
	INSPECTION_CONTEXT_TIMEOUT_MS,
	INSPECTION_EMAIL_TIMEOUT_MS,
	INSPECTION_FIELD_NOTES_TIMEOUT_MS,
	INSPECTION_FINDING_ATTEMPTS,
	INSPECTION_FINDING_RANKS_TIMEOUT_MS,
	INSPECTION_FINDING_TIMEOUT_MS,
	INSPECTION_FINDING_TITLES_TIMEOUT_MS,
	INSPECTION_OUTAGE_LIMIT_MS,
	INSPECTION_PIN_TIMEOUT_MS,
	INSPECTION_PODCAST_EPISODE_RECORDING_MS,
	INSPECTION_RECHECK_TIMEOUT_MS,
	INSPECTION_RECORDING_PAUSE_ASK_MS,
	INSPECTION_RECORDING_PAUSE_WAIT_MS,
	INSPECTION_RENDERING_POLL_MS,
	INSPECTION_SHORT_ATTEMPTS,
	INSPECTION_SNAPSHOT_TIMEOUT_MS,
	MAX_TOPIC_VIDEO_RENDER_MS,
	SHORT_WRITE_ATTEMPTS,
	SHORT_WRITE_TIMEOUT_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import {
	CancellationScope,
	condition,
	defineSignal,
	executeChild,
	isCancellation,
	patched,
	proxyActivities,
	setHandler,
	sleep,
} from "@temporalio/workflow"
import type * as activities from "./runInspectionActivities"
import type { findInspectionFindingsActivity as findActivity, InspectionActivityInput } from "./runInspectionActivities"
import { runThroughShutdowns } from "./shutdownReschedule"

// the podcast episode's recording runs as a child on this queue and a read preview takes a slot of the queue.
// one bundle holds the Inspection, recording and read preview workflows
export { previewInspectionReadWorkflow } from "./previewInspectionRead"
export { recordInspectionPodcastEpisodeWorkflow } from "./recordInspectionPodcastEpisode"

// the patches that add the field notes, the finding titles, and the finding ranks after the comparison
const FIELD_NOTES_PATCH = "inspection-field-notes"
const FINDING_TITLES_PATCH = "inspection-finding-titles"
const FINDING_RANKS_PATCH = "inspection-finding-ranks"

// each long step's attempts, on the Inspection's own queue
const SHORT_RETRY = { maximumAttempts: INSPECTION_SHORT_ATTEMPTS }
const { pinInspectionCommitActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_PIN_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
const { readInspectionContextActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_CONTEXT_TIMEOUT_MS,
	retry: SHORT_RETRY,
})

// the snapshot and the rechecks heartbeat, so a killed worker's attempt is retried without waiting out its timeout
const { storeInspectionSnapshotActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_SNAPSHOT_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
const { recheckInspectionFindingsActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_RECHECK_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: SHORT_RETRY,
})

// the finding pass's timeout for one attempt and its heartbeat, with the attempts it has left set for each run
const FINDING_OPTIONS = {
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_FINDING_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
}

// the comparison, the field notes, the finding titles, the finding ranks, and the email on the short writes' queue, so
// none waits behind a finding pass for a slot
const { compareInspectionFindingsActivity, publishInspectionFallbackActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_COMPARE_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
const { updateInspectionFieldNotesActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_FIELD_NOTES_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
const { writeInspectionFindingTitlesActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_FINDING_TITLES_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
const { rankInspectionFindingsActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_FINDING_RANKS_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
const { sendInspectionEmailActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_EMAIL_TIMEOUT_MS,
	retry: SHORT_RETRY,
})

// the stage writes, the pause's asks, the success, the topic video's status, and the failure
const {
	writeInspectionStageActivity,
	askInspectionRecordingPauseActivity,
	succeedInspectionActivity,
	readInspectionTopicVideoStatusActivity,
	failInspectionActivity,
} = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: SHORT_WRITE_TIMEOUT_MS,
	retry: { maximumAttempts: SHORT_WRITE_ATTEMPTS },
})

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

async function runLegacyInspection({ inspectionId, reservedCents }: InspectionWorkflowInput): Promise<void> {
	// each stage is written with the reservation it holds before its steps run
	const activityInput = { inspectionId, reservedCents }
	const enterStage = (stage: InspectionStage): Promise<void> =>
		writeInspectionStageActivity({ ...activityInput, stage })
	try {
		// the pin, which ends the Inspection itself if it finds a pause
		await enterStage("pinning")
		if ((await pinInspectionCommitActivity(inspectionId)) === "paused") {
			return
		}

		// the snapshot and the context
		await enterStage("snapshotting")
		await storeInspectionSnapshotActivity(inspectionId)
		await enterStage("reading")
		const context = await readInspectionContextActivity(activityInput)

		// the finding pass and the architecture read, scheduled again after each shutdown
		await enterStage("finding")
		await runThroughShutdowns(INSPECTION_FINDING_ATTEMPTS, (attemptsLeft) => {
			const { findInspectionFindingsActivity } = proxyActivities<typeof activities>({
				...FINDING_OPTIONS,
				retry: { maximumAttempts: attemptsLeft },
			})
			return findInspectionFindingsActivity({ ...activityInput, context })
		})

		// the rechecks, then the comparison that writes the findings
		await enterStage("comparing")
		await recheckInspectionFindingsActivity(activityInput)
		await compareInspectionFindingsActivity(activityInput)

		// the field notes, whose failure its activity reports and leaves the Inspection alone. a workflow under way from
		// before the field notes goes on without them
		if (patched(FIELD_NOTES_PATCH)) {
			await updateInspectionFieldNotesActivity(activityInput).catch(() => undefined)
		}

		// the finding titles, whose failure its activity reports and leaves the findings untitled for the next Inspection.
		// a workflow under way from before the titles goes on without them
		if (patched(FINDING_TITLES_PATCH)) {
			await writeInspectionFindingTitlesActivity(activityInput).catch(() => undefined)
		}

		// the finding ranks, whose failure its activity reports and leaves the findings in impact order. a workflow under
		// way from before the ranks goes on without them
		if (patched(FINDING_RANKS_PATCH)) {
			await rankInspectionFindingsActivity(activityInput).catch(() => undefined)
		}

		// the recording, once no admin's recording pause holds it, which ends the Inspection after a day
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

		// the success at the publish, then the email, whose failure its activity reports and leaves the success alone
		await succeedInspectionActivity(inspectionId)
		await sendInspectionEmailActivity(inspectionId).catch(() => undefined)

		// the rendering stage lasts until waitForTopicVideo returns, and a paused topic video never started
		await enterStage("rendering")
		if (recording.isTopicVideoStarted) {
			await waitForTopicVideo(inspectionId)
		}
		await enterStage("done")
	} catch (error) {
		// the failure is written even if the workflow was cancelled by a stop, and a succeeded Inspection keeps its status
		await CancellationScope.nonCancellable(() =>
			failInspectionActivity({ inspectionId, failureReason: toInspectionFailureReason(error) }),
		)
		throw error
	}
}

// ask every 15 minutes while an admin's recording pause is on, renewing the reservation at each ask, and return
// whether the pause went off within a day
async function waitOutRecordingPause(inspectionId: string): Promise<boolean> {
	let waitedMs = 0
	while (await askInspectionRecordingPauseActivity(inspectionId)) {
		// a pause still on after a day ends the wait
		if (waitedMs >= INSPECTION_RECORDING_PAUSE_WAIT_MS) {
			return false
		}
		await sleep(INSPECTION_RECORDING_PAUSE_ASK_MS)
		waitedMs += INSPECTION_RECORDING_PAUSE_ASK_MS
	}
	return true
}

// ask for the topic video's status every two minutes until it is ready or failed or its podcast episode is deleted,
// for up to the longest a render runs
async function waitForTopicVideo(inspectionId: string): Promise<void> {
	for (let waitedMs = 0; waitedMs < MAX_TOPIC_VIDEO_RENDER_MS; waitedMs += INSPECTION_RENDERING_POLL_MS) {
		// a ready or failed topic video, or a deleted podcast episode, ends the stage
		const topicVideoStatus = await readInspectionTopicVideoStatusActivity(inspectionId)
		if (topicVideoStatus === "ready" || topicVideoStatus === "failed" || topicVideoStatus === "podcastEpisodeDeleted") {
			return
		}
		await sleep(INSPECTION_RENDERING_POLL_MS)
	}
}

// the reason an Inspection failed with: a stop by hand, an archive past its limits, or any other error
function toInspectionFailureReason(error: unknown): InspectionFailureReason {
	if (isCancellation(error)) {
		return "stopped"
	}
	const isArchiveTooLarge = toActivityApplicationFailure(error)?.type === ARCHIVE_TOO_LARGE_FAILURE_TYPE
	return isArchiveTooLarge ? "archiveTooLarge" : "error"
}

// collect independent failures without swallowing a user cancellation
async function attemptInspectionActivity<Result>(
	executeActivity: () => Promise<Result>,
	fallback: Result,
): Promise<Result> {
	try {
		return await executeActivity()
	} catch (error) {
		// propagate owner cancellation to the noncancellable finalizer.
		if (isCancellation(error)) {
			throw error
		}
		return fallback
	}
}

// wait durably and resume a pending real step when the route has no free probe
async function runInspectionFindingPass(
	input: InspectionActivityInput,
	context: Parameters<typeof findActivity>[0]["context"],
	isStopRequested?: () => boolean,
): ReturnType<typeof findActivity> {
	let outageDeadlineMs = 0
	let retryDelayMs = 30_000
	for (;;) {
		// release the activity slot while the provider is down
		const findingAttempt = await runThroughShutdowns(INSPECTION_FINDING_ATTEMPTS, (attemptsLeft) => {
			const { findInspectionFindingsActivity } = proxyActivities<typeof activities>({
				...FINDING_OPTIONS,
				retry: { maximumAttempts: attemptsLeft },
			})
			return findInspectionFindingsActivity({ ...input, context })
		})
		if (typeof findingAttempt === "string" || findingAttempt.ending !== "outage") {
			return findingAttempt
		}

		// retain one deadline across workflow replays
		outageDeadlineMs ||= Date.now() + INSPECTION_OUTAGE_LIMIT_MS
		const remainingOutageMs = outageDeadlineMs - Date.now()
		if (remainingOutageMs <= 0) {
			return findingAttempt
		}
		// stop the wait at the single workflow deadline.
		// count completed timers once, including a final wait without another provider call
		const delayMs = Math.min(retryDelayMs, remainingOutageMs)
		const waitStartedAt = Date.now()
		if (isStopRequested) {
			await condition(isStopRequested, delayMs)
		} else {
			await sleep(delayMs)
		}
		input.outageWaitMs = (input.outageWaitMs ?? 0) + (isStopRequested ? Date.now() - waitStartedAt : delayMs)
		// end the outage without a last paid call at the deadline
		if (Date.now() >= outageDeadlineMs) {
			return findingAttempt
		}
		retryDelayMs = Math.min(300_000, retryDelayMs * 2)
	}
}

// finish the report before any optional model work or recording
async function runDurableInspection(
	{ inspectionId, reservedCents }: InspectionWorkflowInput,
	isStopRequested?: () => boolean,
): Promise<void> {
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
		const findingPassResult = await attemptInspectionActivity(
			() => runInspectionFindingPass(input, context ?? { releases: [], pages: [], costDollars: 0 }, isStopRequested),
			null,
		)
		const passEnding = typeof findingPassResult === "string" ? findingPassResult : findingPassResult?.ending
		if (!findingPassResult) {
			input.gaps?.push({ reason: "error" })
		}
		// mark the part of this pass that exhausted its wait.
		if (passEnding === "outage") {
			input.gaps?.push({ reason: "outage" })
		}
		if (findingPassResult && typeof findingPassResult !== "string") {
			input.revision = findingPassResult.revision
		}

		// retain accepted issues on a failed recheck or comparison
		await writeStage("comparing")
		if (passEnding !== "outage" && findingPassResult) {
			const hasRecheckedFindings = await attemptInspectionActivity(async () => {
				await recheckInspectionFindingsActivity(input)
				return true
			}, false)
			// keep the pass even if verification exhausted its attempts.
			if (!hasRecheckedFindings) {
				input.gaps?.push({ reason: "recheck" })
			}
		}
		// publish the available results before any optional work.
		const comparisonResult = await attemptInspectionActivity(() => compareInspectionFindingsActivity(input), null)
		if (!comparisonResult && !(await publishInspectionFallbackActivity(input))) {
			throw new Error("Inspection has no reportable evidence")
		}
		await succeedInspectionActivity(inspectionId)
		await writeStage("recording")

		// avoid any paid enrichment after outage expiry
		if (passEnding === "outage") {
			await attemptInspectionActivity(() => sendInspectionEmailActivity(inspectionId), undefined)
			await writeStage("done")
			return
		}
		// keep enrichment failures independent of each other.
		await attemptInspectionActivity(() => updateInspectionFieldNotesActivity(input), undefined)
		await attemptInspectionActivity(() => writeInspectionFindingTitlesActivity(input), undefined)
		await attemptInspectionActivity(() => rankInspectionFindingsActivity(input), undefined)
		await finishInspectionRecording(inspectionId, writeStage)
	} catch (error) {
		await CancellationScope.nonCancellable(() =>
			failInspectionActivity({ inspectionId, isDurable: true, failureReason: toInspectionFailureReason(error) }),
		)
		throw error
	}
}

// release mail on the first pause, skip, failure, timeout or episode publication
async function finishInspectionRecording(
	inspectionId: string,
	writeStage: (inspectionStage: InspectionStage) => Promise<void>,
): Promise<void> {
	// release the email immediately if recording is paused or the pause check fails
	const sendReport = (): Promise<void> =>
		attemptInspectionActivity(() => sendInspectionEmailActivity(inspectionId), undefined)
	let isRecordingPaused = await attemptInspectionActivity(() => askInspectionRecordingPauseActivity(inspectionId), null)
	const shouldSendBeforeRecording = isRecordingPaused !== false
	if (shouldSendBeforeRecording) {
		await sendReport()
	}
	// leave a paused recording time to resume after the email has gone out
	let recordingPauseMs = 0
	while (isRecordingPaused && recordingPauseMs < INSPECTION_RECORDING_PAUSE_WAIT_MS) {
		await sleep(INSPECTION_RECORDING_PAUSE_ASK_MS)
		recordingPauseMs += INSPECTION_RECORDING_PAUSE_ASK_MS
		isRecordingPaused = await attemptInspectionActivity(() => askInspectionRecordingPauseActivity(inspectionId), null)
	}

	// let the child own its deadline and never delay mail for the film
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
								args: [{ inspectionId }],
							},
						),
					null,
				)
			: null
	if (!shouldSendBeforeRecording) {
		await sendReport()
	}
	// leave film rendering outside the email deadline.
	await writeStage("rendering")
	if (episodeResult?.isTopicVideoStarted) {
		await attemptInspectionActivity(() => waitForTopicVideo(inspectionId), undefined)
	}
	await writeStage("done")
}
