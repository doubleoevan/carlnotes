// the inspections queue group's Worker: an Inspection's workflow and its long steps, apart from the scans so a finding
// pass never shares a replica, its slots, or its restarts with them

import { INSPECTION_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import { inspectionConcurrency } from "@carlnotes/server/inspectionSettings"
import type { CreateWorkerOptions } from "./temporalWorkers"
import * as inspectionActivities from "./workflows/runInspectionActivities"

/**
 * Creates the inspections queue group's Worker through the create function and returns it: an Inspection's workflow,
 * the recording's child workflow, and the pin, the snapshot, the context, the finding pass, and the rechecks, on
 * INSPECTION_CONCURRENCY slots.
 */
export function createInspectionWorkers<CreatedWorker>(
	createWorker: (workerOptions: CreateWorkerOptions) => CreatedWorker,
): CreatedWorker[] {
	return [
		createWorker({
			workflowsUrl: new URL("./workflows/runInspection.ts", import.meta.url),
			activities: inspectionActivities,
			taskQueue: INSPECTION_TASK_QUEUE,
			maxConcurrentActivityTaskExecutions: inspectionConcurrency(),
		}),
	]
}
