import {
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_TASK_QUEUE,
	type InspectionPodcastEpisodeResult,
	type InspectionPodcastEpisodeWorkflowInput,
	toInspectionPodcastEpisodeWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { INSPECTION_OUTAGE_LIMIT_MS, INSPECTION_PODCAST_EPISODE_RECORDING_MS } from "@carlnotes/pipeline/stageTimeouts"
import { condition, patched, sleep, startChild } from "@temporalio/workflow"
import {
	askInspectionRecordingPauseActivity,
	attemptInspectionActivity,
	publishInspectionFallbackActivity,
} from "./inspectionWorkflowActivities"
import type { InspectionActivityInput } from "./runInspectionActivities"

export type InterimMedia = { publication?: Promise<void>; recording?: Promise<InspectionPodcastEpisodeResult | null> }

// Share the same bounded provider wait across the finding and verification stages.
export async function retryDuringOutage<Result>(
	input: InspectionActivityInput,
	media: InterimMedia,
	isStopRequested: (() => boolean) | undefined,
	runAttempt: () => Promise<Result>,
	isOutage: (result: Result) => boolean,
): Promise<Result> {
	let outageDeadlineMs = 0
	let retryDelayMs = 30_000
	for (;;) {
		const attempt = await runAttempt()
		if (!isOutage(attempt)) {
			return attempt
		}

		// Start the timer at the first failed attempt while publication proceeds independently.
		if (!media.publication && shouldPublishInterim(outageDeadlineMs, isStopRequested)) {
			if (patched("inspection-parallel-interim")) {
				outageDeadlineMs = Date.now() + INSPECTION_OUTAGE_LIMIT_MS
				media.publication = publishInterimReport(input, media)
			} else {
				await publishInterimReport(input, media)
			}
		}
		// Preserve the earlier timer position when replaying a sequential history.
		outageDeadlineMs ||= Date.now() + INSPECTION_OUTAGE_LIMIT_MS
		const remainingOutageMs = outageDeadlineMs - Date.now()
		if (remainingOutageMs <= 0) {
			return attempt
		}
		// stop the wait at the single workflow deadline.
		// count completed timers once, including a final wait without another provider call
		const delayMs = Math.min(retryDelayMs, remainingOutageMs)
		const waitStartedAt = Date.now()
		// Exit before a still-paused provider can dispatch another attempt.
		if (await stopDuringOutage(isStopRequested, delayMs)) {
			return attempt
		}
		input.outageWaitMs = (input.outageWaitMs ?? 0) + (isStopRequested ? Date.now() - waitStartedAt : delayMs)
		// end the outage without a last paid call at the deadline
		if (Date.now() >= outageDeadlineMs) {
			return attempt
		}
		retryDelayMs = Math.min(300_000, retryDelayMs * 2)
	}
}

function shouldPublishInterim(deadline: number, stopped?: () => boolean): boolean {
	return !deadline && !stopped?.() && patched("inspection-interim-report")
}
// Leave the timer unchanged on histories without Stop signals.
async function stopDuringOutage(isStopRequested: (() => boolean) | undefined, delayMs: number): Promise<boolean> {
	if (isStopRequested) {
		return (await condition(isStopRequested, delayMs)) && patched("inspection-stop-during-outage")
	}
	await sleep(delayMs)
	return false
}
// Leave the active reservation with the finding pass.
async function publishInterimReport(input: InspectionActivityInput, media: InterimMedia): Promise<void> {
	const published = await attemptInspectionActivity(
		() => publishInspectionFallbackActivity({ ...input, interim: true }),
		false,
	)
	if (
		!published ||
		(await attemptInspectionActivity(() => askInspectionRecordingPauseActivity(input.inspectionId, true), true))
	) {
		return
	}
	// Allow the provider timers to proceed while the episode records.
	const child = await attemptInspectionActivity(
		() =>
			startChild<(input: InspectionPodcastEpisodeWorkflowInput) => Promise<InspectionPodcastEpisodeResult>>(
				INSPECTION_PODCAST_EPISODE_WORKFLOW,
				{
					workflowId: toInspectionPodcastEpisodeWorkflowId(input.inspectionId),
					taskQueue: INSPECTION_TASK_QUEUE,
					args: [{ inspectionId: input.inspectionId, fromStoredReport: true, interim: true }],
					workflowExecutionTimeout: INSPECTION_PODCAST_EPISODE_RECORDING_MS,
					parentClosePolicy: "ABANDON",
				},
			),
		null,
	)
	if (child) {
		media.recording = child.result().catch(() => null)
	}
}
