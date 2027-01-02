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

export type InterimMedia = {
	useRecordingQueues?: boolean
	publication?: Promise<void>
	recording?: Promise<InspectionPodcastEpisodeResult | null>
}

// Share the same bounded provider wait across the finding and verification stages.
export async function retryDuringOutage<Result>(
	input: InspectionActivityInput,
	media: InterimMedia,
	isStopRequested: (() => boolean) | undefined,
	runAttempt: () => Promise<Result>,
	isOutage: (result: Result) => boolean,
	toRemainingDollars: (result: Result) => number = () => 0,
): Promise<Result> {
	let outageDeadlineMs = 0
	let retryDelayMs = 30_000
	let previousRemainingDollars = 0
	// Try again after each wait until the provider answers or the outage's hour is over.
	for (;;) {
		const attempt = await runAttempt()
		if (!isOutage(attempt)) {
			return attempt
		}

		// Give this outage its own hour if the provider answered after the one before it.
		const remainingDollars = toRemainingDollars(attempt)
		if (outageDeadlineMs && remainingDollars < previousRemainingDollars && patched("inspection-outage-hour")) {
			outageDeadlineMs = Date.now() + INSPECTION_OUTAGE_LIMIT_MS
			retryDelayMs = 30_000
		}
		previousRemainingDollars = remainingDollars

		// Start the timer at the first failed attempt while publication proceeds independently.
		if (!media.publication && shouldPublishInterim(outageDeadlineMs, isStopRequested)) {
			outageDeadlineMs = await startInterimReport(input, media)
		}
		// Preserve the earlier timer position when replaying a sequential history.
		outageDeadlineMs ||= Date.now() + INSPECTION_OUTAGE_LIMIT_MS
		const remainingOutageMs = outageDeadlineMs - Date.now()
		if (remainingOutageMs <= 0) {
			return attempt
		}
		// stop the wait at the single workflow deadline.
		const delayMs = Math.min(retryDelayMs, remainingOutageMs)
		// Exit before a still-paused provider can dispatch another attempt.
		if (await waitDuringOutage({ input, isStopRequested, delayMs })) {
			return attempt
		}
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
// Return the deadline of an outage that starts beside its interim report, or zero after a sequential report.
async function startInterimReport(input: InspectionActivityInput, media: InterimMedia): Promise<number> {
	if (!patched("inspection-parallel-interim")) {
		await publishInterimReport(input, media)
		return 0
	}
	media.publication = publishInterimReport(input, media)
	return Date.now() + INSPECTION_OUTAGE_LIMIT_MS
}

type WaitDuringOutageOptions = {
	input: InspectionActivityInput
	isStopRequested: (() => boolean) | undefined
	delayMs: number
}
// Return whether the owner stopped the Inspection during the wait.
async function waitDuringOutage({ input, isStopRequested, delayMs }: WaitDuringOutageOptions): Promise<boolean> {
	const waitStartedAt = Date.now()
	if (await stopDuringOutage(isStopRequested, delayMs)) {
		return true
	}
	// count completed timers once, including a final wait without another provider call
	input.outageWaitMs = (input.outageWaitMs ?? 0) + (isStopRequested ? Date.now() - waitStartedAt : delayMs)
	return false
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
					args: [
						{
							inspectionId: input.inspectionId,
							fromStoredReport: true,
							interim: true,
							...(media.useRecordingQueues ? { useRecordingQueues: true } : {}),
						},
					],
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
