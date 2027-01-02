// Record the Inspection’s podcast episode from a new script or a stored report.

import type {
	InspectionPodcastEpisodeResult,
	InspectionPodcastEpisodeWorkflowInput,
} from "@carlnotes/contracts/inspectionWork"
import {
	PODCAST_EPISODE_ENCODE_TASK_QUEUE,
	PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_TASK_QUEUE,
} from "@carlnotes/contracts/podcastEpisodeWork"
import { toWorkflowFailureReason } from "@carlnotes/contracts/scanFailure"
import {
	TOPIC_VIDEO_TASK_QUEUE,
	TOPIC_VIDEO_WORKFLOW,
	toTopicVideoWorkflowId,
} from "@carlnotes/contracts/topicVideoWork"
import type { SpeechTier } from "@carlnotes/models/budget"
import type {
	InspectionScriptCallOptions,
	SavedInspectionScript,
} from "@carlnotes/pipeline/inspections/writeInspectionPodcastEpisodeScript"
// the timeouts and retry policies of this workflow's activities, which the reaper's limit is derived from
import {
	FLEX_CHAPTER_TOTAL_TIMEOUT_MS,
	HEARTBEAT_TIMEOUT_MS,
	INSPECTION_FLEX_CHAPTER_TIMEOUT_MS,
	INSPECTION_PODCAST_ENCODE_TIMEOUT_MS,
	INSPECTION_SNAPSHOT_TIMEOUT_MS,
	INSPECTION_STANDARD_CHAPTER_TIMEOUT_MS,
	PODCAST_CHAPTER_RETRY_POLICY,
	PODCAST_ENCODE_ATTEMPTS,
	PODCAST_IMAGE_RETRY_POLICY,
	PODCAST_IMAGE_TIMEOUT_MS,
	PODCAST_SCRIPT_TIMEOUT_MS,
	PODCAST_SCRIPT_TOTAL_TIMEOUT_MS,
	PODCAST_WRITE_ATTEMPTS,
	PODCAST_WRITE_TIMEOUT_MS,
	STANDARD_CHAPTER_TOTAL_TIMEOUT_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import {
	ApplicationFailure,
	isCancellation,
	ParentClosePolicy,
	patched,
	proxyActivities,
	sleep,
	startChild,
	workflowInfo,
} from "@temporalio/workflow"
import type * as podcastEpisodeActivities from "./recordPodcastEpisodeActivities"
import type { RecordedChapterAttempt } from "./recordPodcastEpisodeActivities"

// the writes and the topic video setting's read are idempotent, so they may retry
const WRITE_RETRY = { maximumAttempts: PODCAST_WRITE_ATTEMPTS }
const {
	planInspectionPodcastEpisode,
	narrateStoredInspection,
	saveInspectionPodcastEpisodeScript,
	failPodcastEpisode,
	selectNewTopicVideoRenderVersion,
} = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: PODCAST_WRITE_TIMEOUT_MS,
	retry: WRITE_RETRY,
})

// the publish reads the pinned snapshot for the code stills before its write
const { publishInspectionPodcastEpisode } = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_SNAPSHOT_TIMEOUT_MS,
	retry: WRITE_RETRY,
})

// a script activity fails for good on a spent budget or on a script rejected on every draft, and retries any other
// failure until an hour after it was scheduled
const { outlineInspectionPodcastEpisode, writeInspectionPodcastEpisodeChapter } = proxyActivities<
	typeof podcastEpisodeActivities
>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: PODCAST_SCRIPT_TIMEOUT_MS,
	scheduleToCloseTimeout: PODCAST_SCRIPT_TOTAL_TIMEOUT_MS,
	retry: PODCAST_CHAPTER_RETRY_POLICY,
})

// Bound primary attempts so an unavailable script route leaves time for audio.
const scriptActivities = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: PODCAST_SCRIPT_TIMEOUT_MS,
	scheduleToCloseTimeout: PODCAST_SCRIPT_TOTAL_TIMEOUT_MS,
	retry: { ...PODCAST_CHAPTER_RETRY_POLICY, maximumAttempts: 3 },
})

// Give each interim route one short retry while the parent continues checking provider access.
const interimScriptActivities = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: "45 seconds",
	scheduleToCloseTimeout: "2 minutes",
	retry: { initialInterval: "10 seconds", maximumAttempts: 2 },
})

// a creation or manual Inspection's chapter on the standard tier, on the recording queue
const { recordPodcastEpisodeChapter: recordStandardChapter } = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_STANDARD_CHAPTER_TIMEOUT_MS,
	scheduleToCloseTimeout: STANDARD_CHAPTER_TOTAL_TIMEOUT_MS,
	retry: PODCAST_CHAPTER_RETRY_POLICY,
})

// a scheduled Inspection's chapter on the flex tier, on the scheduled chapter queue, waiting up to six hours
const { recordPodcastEpisodeChapter: recordFlexChapter } = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_FLEX_CHAPTER_TIMEOUT_MS,
	scheduleToCloseTimeout: FLEX_CHAPTER_TOTAL_TIMEOUT_MS,
	retry: PODCAST_CHAPTER_RETRY_POLICY,
})

// the encode on its own queue. it heartbeats, so an encode whose worker was killed is tried again after two minutes
const { encodePodcastEpisode } = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_ENCODE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_PODCAST_ENCODE_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: { maximumAttempts: PODCAST_ENCODE_ATTEMPTS },
})

// the podcast episode image draws after the publish, and a failure leaves the podcast episode without one
const { drawPodcastEpisodeImageActivity } = proxyActivities<typeof podcastEpisodeActivities>({
	taskQueue: PODCAST_EPISODE_TASK_QUEUE,
	startToCloseTimeout: PODCAST_IMAGE_TIMEOUT_MS,
	retry: PODCAST_IMAGE_RETRY_POLICY,
})

// the podcast episode, the user its speech bills, and its tier
type RecordChaptersOptions = {
	podcastEpisodeId: string
	billedUserId: string
	speechTier: SpeechTier
	chapterCount: number
}

/**
 * Records the script and reports whether the parent should wait for the film.
 */
export async function recordInspectionPodcastEpisodeWorkflow({
	inspectionId,
	fromStoredReport,
	interim,
	replaceInterim,
}: InspectionPodcastEpisodeWorkflowInput): Promise<InspectionPodcastEpisodeResult> {
	// the row, written whatever the Topic's podcast switch holds, and its plan
	const { podcastEpisodeId, billedUserId, speechTier, plan } = await (fromStoredReport
		? planInspectionPodcastEpisode(inspectionId, true)
		: planInspectionPodcastEpisode(inspectionId))

	// Keep the old decision sequence when replaying recorded activity results.
	const isScriptRecoveryEnabled = patched("inspection-written-script-recovery")
	let isInterimEpisode = interim
	// Mark a failed recording independently of the published report.
	try {
		// the script, then each chapter's speech
		const scriptCallOptions = {
			inspectionId,
			podcastEpisodeId,
			billedUserId,
			plan,
			...(replaceInterim ? { replaceInterim: true } : {}),
		}
		const savedInspectionScript = isScriptRecoveryEnabled
			? await prepareScript(
					{
						...scriptCallOptions,
						fromStoredReport,
						scriptRunId: interim ? "interim" : "final",
						recordingRunId: workflowInfo().runId,
					},
					interim,
				)
			: await (fromStoredReport
					? narrateStoredInspection(scriptCallOptions)
					: writeInspectionScript(scriptCallOptions).catch((error) => {
							// Preserve cancellation and old workflow histories.
							if (isCancellation(error) || !patched("inspection-script-from-report")) {
								throw error
							}
							return narrateStoredInspection(scriptCallOptions)
						}))
		// Retain a playable interim without paying for duplicate speech.
		const { keepInterim: shouldKeepInterim, pendingScript: isScriptPending } = savedInspectionScript
		if (shouldKeepInterim) {
			return { podcastEpisodeId, isTopicVideoStarted: false }
		}
		const { chapterTitles, findingHighlights } = savedInspectionScript
		// Preserve the original film command when a pre-patch recording resumes.
		if (isScriptRecoveryEnabled && isScriptPending) {
			isInterimEpisode = true
		}
		// Record the saved narration regardless of how it was written.
		const recordChaptersOptions = { podcastEpisodeId, billedUserId, speechTier, chapterCount: chapterTitles.length }
		const recordedChapters = await recordChapters(recordChaptersOptions)

		// join the recorded chapters with the cues and their titles' markers, then publish
		const recordedChapterPositions = recordedChapters.map((recordedChapter) => recordedChapter.position)
		const inspectionMix = { chapterTitles: recordedChapterPositions.map((position) => chapterTitles[position] ?? "") }
		const encodedPodcastEpisode = await encodePodcastEpisode(podcastEpisodeId, recordedChapters, inspectionMix)
		await publishInspectionPodcastEpisode({
			inspectionId,
			findingHighlights,
			podcastEpisodeId,
			encodedPodcastEpisode,
			speechTier,
			chapterAttemptCounts: recordedChapters.map((recordedChapter) => recordedChapter.attemptCount),
			recordedChapterPositions,
		})
	} catch (error) {
		await failPodcastEpisode({ podcastEpisodeId, reason: toWorkflowFailureReason(error) })
		throw error
	}

	// the published podcast episode's own image, then its topic video
	await drawPodcastEpisodeImageActivity(podcastEpisodeId).catch(() => undefined)
	const hasStartedTopicVideo = await startTopicVideo(podcastEpisodeId, isInterimEpisode, replaceInterim)
	return {
		podcastEpisodeId,
		isTopicVideoStarted: hasStartedTopicVideo && !(isScriptRecoveryEnabled && isInterimEpisode),
	}
}

// Keep report membership separate from the decision to narrate an interim.
async function prepareScript(options: InspectionScriptCallOptions, interim?: boolean): Promise<SavedInspectionScript> {
	// A read provider outage can leave the separate script route available.
	try {
		// Stage a final report script even when the parent omitted the replacement flag.
		return await writeInspectionScript(
			options.fromStoredReport && !interim ? { ...options, replaceInterim: true } : options,
		)
	} catch (error) {
		// Propagate cancellation before requesting any narration.
		if (isCancellation(error)) {
			throw error
		}
		return narrateStoredInspection(options)
	}
}

// Retry only a failed part on the script route's fallback.
async function tryScriptWithFallback<T>(call: (shouldUseFallback: boolean) => Promise<T>): Promise<T> {
	try {
		return await call(false)
	} catch (error) {
		// Honor cancellation and budget refusals on every route.
		if (isCancellation(error) || (error as { cause?: { type?: string } })?.cause?.type === "BudgetSpent") {
			throw error
		}
		return call(true)
	}
}

// write the outline, each chapter against it in parallel, and the saved script. a recording that already saved its
// script gets no chapter title from the outline, writes no chapter, and keeps the saved script
async function writeInspectionScript(scriptCallOptions: InspectionScriptCallOptions): Promise<SavedInspectionScript> {
	// Bound only the interim edition. Pre-patch recordings still use the original activities.
	const { scriptRunId: scriptEdition } = scriptCallOptions
	const shouldRetryScript = !!scriptEdition
	const writer = scriptEdition === "interim" ? interimScriptActivities : scriptActivities
	const outline = shouldRetryScript
		? await tryScriptWithFallback((shouldUseFallback) =>
				writer.outlineInspectionPodcastEpisode({ ...scriptCallOptions, useFallback: shouldUseFallback }),
			)
		: await outlineInspectionPodcastEpisode(scriptCallOptions)
	// Keep successful chapters when another chapter needs the alternate route.
	const chapters = outline.chapterTitles.map((_, chapterIndex) =>
		shouldRetryScript
			? tryScriptWithFallback((shouldUseFallback) =>
					writer.writeInspectionPodcastEpisodeChapter({
						...scriptCallOptions,
						outline,
						chapterIndex,
						useFallback: shouldUseFallback,
					}),
				)
			: writeInspectionPodcastEpisodeChapter({ ...scriptCallOptions, outline, chapterIndex }),
	)
	// Settle sibling receipts before switching to a temporary recording.
	const writtenChapters = shouldRetryScript ? await settleScriptChapters(chapters) : await Promise.all(chapters)
	return saveInspectionPodcastEpisodeScript({
		podcastEpisodeId: scriptCallOptions.podcastEpisodeId,
		plan: scriptCallOptions.plan,
		...(shouldRetryScript &&
			scriptCallOptions.replaceInterim && {
				revision: { inspectionId: scriptCallOptions.inspectionId, outline },
			}),
		writtenChapters,
	})
}

// Wait for the last outstanding draft even when one chapter exhausts both routes.
async function settleScriptChapters<T>(chapters: Promise<T>[]): Promise<T[]> {
	const results = await Promise.allSettled(chapters)
	const failed =
		results.find((row) => row.status === "rejected" && isCancellation(row.reason)) ??
		results.find((row) => row.status === "rejected")
	// Prefer cancellation over a draft failure.
	if (failed?.status === "rejected") {
		throw failed.reason
	}
	return results.flatMap((row) => (row.status === "fulfilled" ? [row.value] : []))
}

// record every chapter in parallel, on the flex tier's queue for a scheduled Inspection. a chapter whose speech fails
// for good fails the podcast episode, because each chapter is a planned finding's
async function recordChapters({
	podcastEpisodeId,
	billedUserId,
	speechTier,
	chapterCount,
}: RecordChaptersOptions): Promise<RecordedChapterAttempt[]> {
	// a script with no chapter has nothing to record. only a Temporal failure ends the workflow, because Temporal repeats
	// the step after any other error
	if (chapterCount === 0) {
		throw ApplicationFailure.nonRetryable(`podcast episode ${podcastEpisodeId} has no chapter to record`)
	}

	// each chapter's speech on its tier, every one settled before the first failure fails the podcast episode
	const recordChapter = speechTier === "flex" ? recordFlexChapter : recordStandardChapter
	const recordChapterResults = await Promise.allSettled(
		Array.from({ length: chapterCount }, (_, position) =>
			recordChapter({ podcastEpisodeId, billedUserId, position, speechTier }),
		),
	)

	// the recorded chapters, or the first failure
	const failedResult = recordChapterResults.find((recordChapterResult) => recordChapterResult.status === "rejected")
	if (failedResult) {
		throw failedResult.reason
	}
	return recordChapterResults.flatMap((recordChapterResult) =>
		recordChapterResult.status === "fulfilled" ? [recordChapterResult.value] : [],
	)
}

// Wait for an interim topic video before replacing its source recording.
async function startTopicVideo(
	podcastEpisodeId: string,
	interim?: boolean,
	replaceInterim?: boolean,
): Promise<boolean> {
	try {
		// topic videos that are off or paused start none
		const renderVersion = await selectNewTopicVideoRenderVersion()
		if (!renderVersion) {
			return false
		}

		// the topic video's own workflow id rejects a second render of the same topic video
		const startTopicVideoWorkflow = (): Promise<{ result: () => Promise<unknown> }> =>
			startChild(TOPIC_VIDEO_WORKFLOW, {
				workflowId: toTopicVideoWorkflowId(podcastEpisodeId),
				taskQueue: TOPIC_VIDEO_TASK_QUEUE,
				args: [
					{
						podcastEpisodeId,
						renderVersion,
						...(!interim && patched("inspection-render-parent") && workflowInfo().parent
							? {
									inspectionWorkflowId: workflowInfo().parent?.workflowId,
									inspectionRunId: workflowInfo().parent?.runId,
								}
							: {}),
					},
				],
				parentClosePolicy:
					interim && patched("stop-interim-inspection-film") ? ParentClosePolicy.TERMINATE : ParentClosePolicy.ABANDON,
			})
		// Allow an expired interim recording's child to close before starting the replacement.
		const topicVideoWorkflow = await startTopicVideoWorkflow().catch(async (error) => {
			if (
				!replaceInterim ||
				error?.name !== "WorkflowExecutionAlreadyStartedError" ||
				!patched("retry-replacement-film")
			) {
				throw error
			}
			// Retry once after Temporal closes the timed-out child.
			await sleep("5 seconds")
			return startTopicVideoWorkflow()
		})
		// Finish the interim film before another recording can replace its inputs.
		if (interim) {
			await topicVideoWorkflow.result().catch(() => undefined)
		}
		return true
	} catch (error) {
		return !replaceInterim && error instanceof Error && error.name === "WorkflowExecutionAlreadyStartedError"
	}
}
