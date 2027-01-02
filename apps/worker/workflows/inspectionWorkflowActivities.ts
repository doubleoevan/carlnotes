import {
	INSPECTION_ENRICHMENT_TASK_QUEUE,
	INSPECTION_TASK_QUEUE,
	INSPECTION_WRITE_TASK_QUEUE,
} from "@carlnotes/contracts/inspectionWork"
import {
	HEARTBEAT_TIMEOUT_MS,
	INSPECTION_COMPARE_TIMEOUT_MS,
	INSPECTION_CONTEXT_TIMEOUT_MS,
	INSPECTION_EMAIL_TIMEOUT_MS,
	INSPECTION_FIELD_NOTES_TIMEOUT_MS,
	INSPECTION_FINDING_RANKS_TIMEOUT_MS,
	INSPECTION_FINDING_TIMEOUT_MS,
	INSPECTION_FINDING_TITLES_TIMEOUT_MS,
	INSPECTION_PIN_TIMEOUT_MS,
	INSPECTION_RECHECK_TIMEOUT_MS,
	INSPECTION_SHORT_ATTEMPTS,
	INSPECTION_SNAPSHOT_TIMEOUT_MS,
	SHORT_WRITE_ATTEMPTS,
	SHORT_WRITE_TIMEOUT_MS,
} from "@carlnotes/pipeline/stageTimeouts"
import { isCancellation, proxyActivities } from "@temporalio/workflow"
import type * as activities from "./runInspectionActivities"

// Isolate slow reads on the Inspection queue.
const SHORT_RETRY = { maximumAttempts: INSPECTION_SHORT_ATTEMPTS }
export const { pinInspectionCommitActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_PIN_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
export const { readInspectionContextActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_CONTEXT_TIMEOUT_MS,
	retry: SHORT_RETRY,
})

// Require heartbeats while processing repository data.
export const { storeInspectionSnapshotActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_SNAPSHOT_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
export const { recheckInspectionFindingsActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_RECHECK_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: SHORT_RETRY,
})

// Limit each finding attempt independently.
export const INSPECTION_FINDING_ACTIVITY_OPTIONS = {
	taskQueue: INSPECTION_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_FINDING_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
}

// Keep comparison and email on the short-write queue.
export const { compareInspectionFindingsActivity, publishInspectionFallbackActivity } = proxyActivities<
	typeof activities
>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_COMPARE_TIMEOUT_MS,
	retry: SHORT_RETRY,
})
// Retain the recorded queue when replaying a workflow from before the rollout.
export function inspectionEnrichmentActivities(useEnrichmentQueue = false) {
	const options = {
		taskQueue: useEnrichmentQueue ? INSPECTION_ENRICHMENT_TASK_QUEUE : INSPECTION_WRITE_TASK_QUEUE,
		retry: SHORT_RETRY,
		...(useEnrichmentQueue ? { heartbeatTimeout: HEARTBEAT_TIMEOUT_MS } : {}),
	}
	const { updateInspectionFieldNotesActivity } = proxyActivities<typeof activities>({
		...options,
		startToCloseTimeout: INSPECTION_FIELD_NOTES_TIMEOUT_MS,
	})
	const { writeInspectionFindingTitlesActivity } = proxyActivities<typeof activities>({
		...options,
		startToCloseTimeout: INSPECTION_FINDING_TITLES_TIMEOUT_MS,
	})
	const { rankInspectionFindingsActivity } = proxyActivities<typeof activities>({
		...options,
		startToCloseTimeout: INSPECTION_FINDING_RANKS_TIMEOUT_MS,
	})
	return { updateInspectionFieldNotesActivity, writeInspectionFindingTitlesActivity, rankInspectionFindingsActivity }
}

// Keep the legacy workflow's activity names and options.
export const {
	updateInspectionFieldNotesActivity,
	writeInspectionFindingTitlesActivity,
	rankInspectionFindingsActivity,
} = inspectionEnrichmentActivities()
export const { sendInspectionEmailActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_WRITE_TASK_QUEUE,
	startToCloseTimeout: INSPECTION_EMAIL_TIMEOUT_MS,
	retry: SHORT_RETRY,
})

export const {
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

// collect independent failures without swallowing a user cancellation
export async function attemptInspectionActivity<Result>(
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
