// the inspections queue group's Workers: an Inspection's workflow and its long steps, apart from the scans so a finding
// pass never shares a replica, its slots, or its restarts with them, and the read previews that people ask for

import {
	INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
	INSPECTION_READ_PREVIEW_TASK_QUEUE,
	INSPECTION_TASK_QUEUE,
} from "@carlnotes/contracts/inspectionWork"
import { checkSourceReader } from "@carlnotes/pipeline/inspections/sourceReader"
import { inspectionConcurrency } from "@carlnotes/server/inspectionSettings"
import type { CreateWorkerOptions } from "./temporalWorkers"
import { previewInspectionReadActivity } from "./workflows/previewInspectionReadActivities"
import * as inspectionActivities from "./workflows/runInspectionActivities"

// how many read previews may run at once on this replica beside its Inspections. each reads up to 50 MB of source
const INSPECTION_READ_PREVIEW_CONCURRENCY = 2

/**
 * Creates the inspections queue group's Workers. Throws an error for a missing source reader or another rules version.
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
		// run the read previews a person waits for, on slots of their own. this Worker needs no workflow bundle
		createWorker({
			activities: { previewInspectionReadActivity },
			taskQueue: INSPECTION_READ_PREVIEW_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: INSPECTION_READ_PREVIEW_CONCURRENCY,
		}),
		// Reserve a single large selection alongside the finding passes.
		createWorker({
			activities: { previewInspectionReadActivity },
			taskQueue: INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: 1,
		}),
	]
}
