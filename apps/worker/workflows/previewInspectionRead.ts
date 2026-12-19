// the read preview workflow estimates the cost of an inspection Topic's next read for a selection too large for the api
// or the sweep to read. the workflow's name must not change because a workflow under way replays by name

import { INSPECTION_TASK_QUEUE, type InspectionReadPreviewInput } from "@carlnotes/contracts/inspectionWork"
import type { InspectionQuotes } from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { HEARTBEAT_TIMEOUT_MS, INSPECTION_READ_PREVIEW_TIMEOUT_MS } from "@carlnotes/pipeline/stageTimeouts"
import { proxyActivities } from "@temporalio/workflow"
import type * as activities from "./previewInspectionReadActivities"

// allow one attempt within the preview's time. the time counts from when the activity is scheduled.
// a heartbeat tells the activity once the time is up
const { previewInspectionReadActivity } = proxyActivities<typeof activities>({
	taskQueue: INSPECTION_TASK_QUEUE,
	scheduleToCloseTimeout: INSPECTION_READ_PREVIEW_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: { maximumAttempts: 1 },
})

/**
 * Estimates the cost of the Topic's next read and returns its quotes, or null if the Topic cannot be inspected.
 */
export async function previewInspectionReadWorkflow(
	previewInput: InspectionReadPreviewInput,
): Promise<InspectionQuotes | null> {
	return await previewInspectionReadActivity(previewInput)
}
