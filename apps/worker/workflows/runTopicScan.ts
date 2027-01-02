// the durable Scan: it runs the pipeline's three stages as activities

import { PODCAST_EPISODE_TASK_QUEUE, toPodcastEpisodeWorkflowId } from "@carlnotes/contracts/podcastEpisodeWork"
import { isWorkflowAlreadyStarted, toWorkflowFailureReason } from "@carlnotes/contracts/scanFailure"
import { SKILL_EXTRACTION_TASK_QUEUE, toSkillExtractionWorkflowId } from "@carlnotes/contracts/skillExtractionWork"
import { TOPIC_MEMORY_TASK_QUEUE } from "@carlnotes/contracts/topicMemoryWork"
import { EXPLAINER_TOPIC_POST_WORKFLOW, TOPIC_POST_TASK_QUEUE } from "@carlnotes/contracts/topicPostWork"
import type * as overageActivities from "@carlnotes/pipeline/manualScanOverage"
import { PUSH_TASK_QUEUE } from "@carlnotes/pipeline/pushWorkflows"
import type { ScanTrigger } from "@carlnotes/pipeline/scanWorkflowClient"
// the attempt counts the retry policies that the temporal activities read
import {
	FINISH_ATTEMPTS,
	FINISH_TIMEOUT_MS,
	HEARTBEAT_TIMEOUT_MS,
	INGEST_ATTEMPTS,
	INGEST_TIMEOUT_MS,
	QUEUED_STAGE_TIMEOUT_MS,
	REVIEW_ATTEMPTS,
	REVIEW_TIMEOUT_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import type { RecordPodcastEpisodeWorkflowInput } from "@carlnotes/pipeline/temporalClient"
import {
	CancellationScope,
	getExternalWorkflowHandle,
	isCancellation,
	log,
	ParentClosePolicy,
	patched,
	proxyActivities,
	startChild,
} from "@temporalio/workflow"
// the workflow that publishes the explainer Topic Post
import type { publishExplainerTopicPostWorkflow } from "./publishTopicPost"
// the workflow that records a succeeded Scan's Podcast Episode
import { recordPodcastEpisodeWorkflow } from "./recordPodcastEpisode"
import type * as scanActivities from "./runTopicScanActivities"
import { retryRateLimitedSources } from "./scanXRetries"
// the workflow that pushes a scheduled Scan's new Findings to phones
import { sendScanPushWorkflow } from "./sendPushNotifications"
// the workflow that emails a completed Scan's outcome, the queue that it runs on, and the signal that ends its wait
import {
	podcastEpisodeOutlineSettledSignal,
	SCAN_EMAIL_TASK_QUEUE,
	type ScanEmailWorkflowInput,
	sendScanEmailWorkflow,
} from "./sendScanEmail"

import { extractSkillEntriesWorkflow, updateTopicMemoriesWorkflow } from "./topicMemories"

// the queue that a Scan's closing writes run on, apart from the scan slots
export const SCAN_CLOSING_TASK_QUEUE = "scan-closing"

// ingest activity may be retried: it dedupes on canonical url. its schedule-to-close bound covers the wait for a scan slot
const { ingestForScan } = proxyActivities<typeof scanActivities>({
	startToCloseTimeout: INGEST_TIMEOUT_MS,
	scheduleToCloseTimeout: QUEUED_STAGE_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: { maximumAttempts: INGEST_ATTEMPTS },
})

// review pays for the fetches and the model calls, so it gets two retries and no more, which cover two worker
// shutdowns close together. it waits for a scan slot behind the other Scans' ingests, so its schedule-to-close bound
// covers that wait too
const { reviewForScan } = proxyActivities<typeof scanActivities>({
	startToCloseTimeout: REVIEW_TIMEOUT_MS,
	scheduleToCloseTimeout: QUEUED_STAGE_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: { maximumAttempts: REVIEW_ATTEMPTS },
})

// the closing writes are idempotent, so they may retry. they are short enough not to need a heartbeat, and they run on
// their own queue with no schedule-to-close bound, so a closing write can fail only by running and never by waiting
const {
	finishScan,
	reportManualScanOverage,
	failScan,
	stopScan,
	reportScanEmailNotStarted,
	reportScanPushNotStarted,
	reportPodcastEpisodeRecordingNotStarted,
	reportTopicMemoriesNotStarted,
} = proxyActivities<typeof scanActivities & typeof overageActivities>({
	taskQueue: SCAN_CLOSING_TASK_QUEUE,
	startToCloseTimeout: FINISH_TIMEOUT_MS,
	retry: { maximumAttempts: FINISH_ATTEMPTS },
})

// Keep the old activity input on replay and let new Scans defer long rate limits.
async function ingestScanSources(scanId: string, topicId: string): Promise<scanActivities.IngestStageResult> {
	const ingestDeadlineMs = Date.now() + QUEUED_STAGE_TIMEOUT_MS
	const ingestResult = patched("scan-x-reset-timer")
		? await ingestForScan(scanId, topicId, true)
		: await ingestForScan(scanId, topicId)
	// Keep Scans with no long resets on the existing path.
	if (ingestResult.xRetries?.length) {
		await retryRateLimitedSources(scanId, topicId, ingestResult, ingestDeadlineMs)
	}
	return ingestResult
}

/**
 * Runs one Topic's Scan to a terminal status. The Scan row is opened by whoever started this workflow,
 * so this fills in that Scan row instead of writing its own.
 */
export async function runTopicScanWorkflow(
	scanId: string,
	topicId: string,
	ownerId: string,
	trigger: ScanTrigger,
	isManualOverage = false,
	useRecordingQueues?: boolean,
): Promise<void> {
	// the Budget spent so far, and the status that the finishScan activity saved
	let spentBudget: scanActivities.IngestStageResult["budget"] | undefined
	let extractionId: string | undefined
	let finishedScanStatus: scanActivities.IngestStageResult["status"] | undefined

	// a stage that throws an error ends the Scan as failed with whatever it had already spent
	try {
		const ingestResult = await ingestScanSources(scanId, topicId)
		spentBudget = ingestResult.budget
		await startExplainerTopicPost(topicId, ingestResult)

		const reviewResult = await reviewForScan(scanId, topicId, ownerId, ingestResult, ingestResult.budget)
		spentBudget = reviewResult.budget

		// a cancelled stage returns what it had instead of throwing an error
		if (CancellationScope.current().consideredCancelled) {
			await stopCancelledScan(scanId)
			return
		}
		extractionId = await finishScan(scanId, topicId, ownerId, ingestResult, reviewResult)
		finishedScanStatus = ingestResult.status
	} catch (error) {
		// a cancel that lands while a stage is waiting rejects that stage instead of returning through it
		if (isCancellation(error)) {
			await stopCancelledScan(scanId)
			return
		}

		// record the failure. if the record itself fails, fail the workflow with the error that failed the Scan, and leave
		// the row to the sweep's reaper
		try {
			await failScan(scanId, toWorkflowFailureReason(error), spentBudget)
		} catch {
			throw error
		}
	}

	// start the Journal separately after success. older histories replay without its child
	await startTopicMemories(scanId, finishedScanStatus)
	await startSkillEntries(extractionId, finishedScanStatus)

	// a succeeded Scan starts its podcast episode recording in its own workflow.
	// a Scan replaying from before the patch started no podcast episode workflow
	const isPodcastEpisodeReadyToRecord = finishedScanStatus === "succeeded" && patched("episode-render-workflow")

	// email a completed Scan's outcome from its own workflow, outside the try so nothing here can fail the Scan.
	// a Scan replaying a closing write from before the patch already sent its email, so the patch marker skips the start
	const isScanEmailReadyToSend = trigger !== "scheduled" || finishedScanStatus === "succeeded"
	if (finishedScanStatus !== undefined && isScanEmailReadyToSend && patched("scan-email-workflow")) {
		// a scheduled Scan's topic scan email goes to the subscribers, and any other Scan reports to whoever ran it
		// or created the Topic. either email waits for the outline of a Podcast Episode that is ready to record
		const scanEmailInput = { scanId, topicId, isPodcastEpisodeReadyToRecord }
		await startScanEmail(
			trigger === "scheduled"
				? { ...scanEmailInput, trigger }
				: { ...scanEmailInput, trigger, reportRecipientUserId: ownerId },
		)
	}

	// a succeeded scheduled Scan pushes its new Findings to phones from its own workflow, beside the topic scan email
	await startScanPush({ scanId, trigger, finishedScanStatus })

	// start the podcast episode recording after the email workflow, so the email workflow exists before the outline signal.
	// the Podcast Episode bills the Scan's owner
	if (isPodcastEpisodeReadyToRecord) {
		const isPodcastEpisodeRecordingStarted = await startPodcastEpisodeRecording({
			scanId,
			topicId,
			billedUserId: ownerId,
			trigger,
			useRecordingQueues,
		})

		// end the email's wait if the podcast episode recording never started
		if (!isPodcastEpisodeRecordingStarted) {
			await signalPodcastEpisodeOutlineSettled(scanId)
		}
	}
	// Report after the Scan closes so a billing retry cannot repeat the Scan or its notifications.
	await reportOverageAfterScan(scanId, trigger, isManualOverage)
}

// Leave older histories and unbilled Scans unchanged.
async function reportOverageAfterScan(scanId: string, trigger: ScanTrigger, isManualOverage: boolean): Promise<void> {
	if (trigger === "manual" && isManualOverage && patched("manual-scan-overage")) {
		await reportManualScanOverage(scanId)
	}
}

// start the workflow of a due explainer Topic Post, as a child that outlives this workflow.
// a Scan that replays from before the patch starts none, and after a failed start the Topic's next Scan tries again
async function startExplainerTopicPost(
	topicId: string,
	{ isExplainerTopicPostDue }: scanActivities.IngestStageResult,
): Promise<void> {
	if (!isExplainerTopicPostDue || !patched("explainer-topic-post")) {
		return
	}
	try {
		await startChild<typeof publishExplainerTopicPostWorkflow>(EXPLAINER_TOPIC_POST_WORKFLOW, {
			workflowId: `explainer-topic-post-${topicId}`,
			taskQueue: TOPIC_POST_TASK_QUEUE,
			parentClosePolicy: ParentClosePolicy.ABANDON,
			args: [topicId],
		})
	} catch (error) {
		// log a failed start, unless an earlier child still works on this Topic
		if (!isWorkflowAlreadyStarted(error)) {
			log.warn("could not start the explainer topic post", { topicId })
		}
	}
}

// save a Scan the user cancelled
function stopCancelledScan(scanId: string): Promise<void> {
	return CancellationScope.nonCancellable(() => stopScan(scanId))
}

// start the Scan's email as a child that outlives this workflow, so the Topic's next Scan never waits on it,
// and return its handle if this call started it. an existing child is left alone, and any other failure is reported
async function startScanEmail(scanEmailWorkflowInput: ScanEmailWorkflowInput): Promise<void> {
	try {
		await startChild(sendScanEmailWorkflow, {
			workflowId: toScanEmailWorkflowId(scanEmailWorkflowInput.scanId),
			taskQueue: SCAN_EMAIL_TASK_QUEUE,
			parentClosePolicy: ParentClosePolicy.ABANDON,
			args: [scanEmailWorkflowInput],
		})
	} catch (error) {
		// a child with this id is the Scan's email, already on its way
		if (isWorkflowAlreadyStarted(error)) {
			return
		}
		await reportScanEmailNotStarted(scanEmailWorkflowInput.scanId, toWorkflowFailureReason(error))
	}
}

// the Scan whose push may start, what asked for it, and how its ingest ended
type StartScanPushOptions = {
	scanId: string
	trigger: ScanTrigger
	finishedScanStatus: scanActivities.IngestStageResult["status"] | undefined
}

// start a succeeded scheduled Scan's push as a child that outlives this workflow. a Scan replaying from before the
// patch started no push, an existing child is left alone, and any other failure is reported
async function startScanPush({ scanId, trigger, finishedScanStatus }: StartScanPushOptions): Promise<void> {
	if (trigger !== "scheduled" || finishedScanStatus !== "succeeded" || !patched("scan-push-workflow")) {
		return
	}
	try {
		await startChild(sendScanPushWorkflow, {
			workflowId: `scan-push-${scanId}`,
			taskQueue: PUSH_TASK_QUEUE,
			parentClosePolicy: ParentClosePolicy.ABANDON,
			args: [{ scanId }],
		})
	} catch (error) {
		// a child with this id is the Scan's push, already on its way
		if (isWorkflowAlreadyStarted(error)) {
			return
		}
		await reportScanPushNotStarted(scanId, toWorkflowFailureReason(error))
	}
}

// the id of a Scan's email workflow
function toScanEmailWorkflowId(scanId: string): string {
	return `scan-email-${scanId}`
}

// end the wait of the Scan's email workflow for the podcast episode outline, through the workflow's id.
// an email workflow that an earlier run of this workflow started gets the signal too
async function signalPodcastEpisodeOutlineSettled(scanId: string): Promise<void> {
	try {
		await getExternalWorkflowHandle(toScanEmailWorkflowId(scanId)).signal(podcastEpisodeOutlineSettledSignal)
	} catch {
		// an email workflow that already finished, or never started, has no wait to end
	}
}

// start the podcast episode recording as a child that outlives this workflow, and return whether a recording is running.
// a child that already exists is left alone, and any other failure to start is reported
async function startPodcastEpisodeRecording(
	recordPodcastEpisodeWorkflowInput: RecordPodcastEpisodeWorkflowInput,
): Promise<boolean> {
	try {
		await startChild(recordPodcastEpisodeWorkflow, {
			workflowId: toPodcastEpisodeWorkflowId(recordPodcastEpisodeWorkflowInput.scanId),
			taskQueue: PODCAST_EPISODE_TASK_QUEUE,
			parentClosePolicy: ParentClosePolicy.ABANDON,
			args: [recordPodcastEpisodeWorkflowInput],
		})
		return true
	} catch (error) {
		// a child with this id is the Scan's Podcast Episode, already recording
		if (isWorkflowAlreadyStarted(error)) {
			return true
		}
		await reportPodcastEpisodeRecordingNotStarted(
			recordPodcastEpisodeWorkflowInput.scanId,
			toWorkflowFailureReason(error),
		)
		return false
	}
}

// the Journal can outlive the Scan and never changes its outcome
async function startTopicMemories(
	scanId: string,
	status: scanActivities.IngestStageResult["status"] | undefined,
): Promise<void> {
	if (status !== "succeeded" || !patched("topic-memory-update")) {
		return
	}
	try {
		await startChild(updateTopicMemoriesWorkflow, {
			workflowId: `topic-memories-${scanId}`,
			taskQueue: TOPIC_MEMORY_TASK_QUEUE,
			parentClosePolicy: ParentClosePolicy.ABANDON,
			args: [scanId],
		})
	} catch (error) {
		// a child with this id is the Scan's update, already on its way
		if (isWorkflowAlreadyStarted(error)) {
			return
		}
		await reportTopicMemoriesStartFailure(scanId, error)
	}
}

// report a topic memory child that could not start. a Scan replaying from before the patch only logged it, and a
// report that fails is logged, so the Scan's podcast episode, email, and push still start
async function reportTopicMemoriesStartFailure(scanId: string, error: unknown): Promise<void> {
	if (!patched("topic-memory-start-report")) {
		log.warn("could not start the topic memory update", { scanId })
		return
	}

	// report it through an activity, since a workflow cannot report by itself
	try {
		await reportTopicMemoriesNotStarted(scanId, toWorkflowFailureReason(error))
	} catch {
		log.warn("could not report a topic memory update that did not start", { scanId })
	}
}

async function startSkillEntries(
	extractionId: string | undefined,
	finishedScanStatus: scanActivities.IngestStageResult["status"] | undefined,
): Promise<void> {
	// Let the durable sweep recover a start that Temporal could not accept.
	if (extractionId && finishedScanStatus === "succeeded" && patched("skill-entries-1")) {
		try {
			// A replay compares the child's id and type, so a history that recorded the Journal's queue still replays.
			await startChild(extractSkillEntriesWorkflow, {
				workflowId: toSkillExtractionWorkflowId(extractionId),
				taskQueue: SKILL_EXTRACTION_TASK_QUEUE,
				parentClosePolicy: ParentClosePolicy.ABANDON,
				args: [extractionId],
			})
		} catch (error) {
			if (!isWorkflowAlreadyStarted(error)) {
				log.warn("Skill extraction queued for recovery")
			}
		}
	}
}
