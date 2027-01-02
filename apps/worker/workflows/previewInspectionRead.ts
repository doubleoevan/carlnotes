// the read preview workflow estimates the cost of an inspection Topic's next read for a person, or for the sweep if the
// selection is too large for it. the workflow's name must not change because a workflow under way replays by name

import {
	INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
	INSPECTION_READ_PREVIEW_TASK_QUEUE,
	INSPECTION_TASK_QUEUE,
	type InspectionReadPreviewInput,
} from "@carlnotes/contracts/inspectionWork"
import type { InspectionQuotes } from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { HEARTBEAT_TIMEOUT_MS, INSPECTION_READ_PREVIEW_TIMEOUT_MS } from "@carlnotes/pipeline/stageTimeouts"
import { proxyActivities } from "@temporalio/workflow"
import type * as activities from "./previewInspectionReadActivities"

// allow one attempt within the preview's time. the time counts from when the activity is scheduled.
// a heartbeat tells the activity once the time is up
const PREVIEW_ACTIVITY_OPTIONS = {
	scheduleToCloseTimeout: INSPECTION_READ_PREVIEW_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: { maximumAttempts: 1 },
}

// Replay old workflows on the original queue and keep the activity type stable.
const largePreviewActivities = proxyActivities<typeof activities>({
	...PREVIEW_ACTIVITY_OPTIONS,
	taskQueue: INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
})
const legacyPreviewActivities = proxyActivities<typeof activities>({
	...PREVIEW_ACTIVITY_OPTIONS,
	taskQueue: INSPECTION_TASK_QUEUE,
})
const smallPreviewActivities = proxyActivities<typeof activities>({
	...PREVIEW_ACTIVITY_OPTIONS,
	taskQueue: INSPECTION_READ_PREVIEW_TASK_QUEUE,
})

/**
 * Estimates the cost of the Topic's next read and returns its quotes, or null if the Topic cannot be inspected.
 */
export async function previewInspectionReadWorkflow(
	previewInput: InspectionReadPreviewInput,
): Promise<InspectionQuotes | null> {
	const { previewInspectionReadActivity } = previewInput.isSmallSelection
		? smallPreviewActivities
		: previewInput.useLargePreviewQueue
			? largePreviewActivities
			: legacyPreviewActivities
	return await previewInspectionReadActivity(previewInput)
}
