// the inspections queue group's Worker: an Inspection's workflow and its long steps, apart from the scans so a finding
// pass never shares a replica, its slots, or its restarts with them

import { INSPECTION_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import { checkSourceReader } from "@carlnotes/pipeline/inspections/sourceReader"
import { inspectionConcurrency } from "@carlnotes/server/inspectionSettings"
import type { CreateWorkerOptions } from "./temporalWorkers"
import { previewInspectionReadActivity } from "./workflows/previewInspectionReadActivities"
import * as inspectionActivities from "./workflows/runInspectionActivities"

/**
 * Creates the inspections queue group's Worker. Throws an error for a missing source reader or another rules version.
 */
export function createInspectionWorkers<CreatedWorker>(
	createWorker: (workerOptions: CreateWorkerOptions) => CreatedWorker,
): CreatedWorker[] {
	checkSourceReader()
	return [
		createWorker({
			workflowsUrl: new URL("./workflows/runInspection.ts", import.meta.url),
			activities: { ...inspectionActivities, previewInspectionReadActivity },
			taskQueue: INSPECTION_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: inspectionConcurrency(),
		}),
	]
}
