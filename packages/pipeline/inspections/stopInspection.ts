// stopping an inspection Topic's running Inspection by hand, which cancels its workflow. the workflow writes the
// failure with the reason `stopped` and releases the reservation, as every ending does

import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { WorkflowNotFoundError } from "@temporalio/client"
import { and, eq } from "drizzle-orm"
import { getClient, withClientDeadline } from "../temporalClient"

// the longest the stop waits for the workflow to write the failure, so a page read after the stop shows it
const STOP_WAIT_MS = 20_000

// a stop that cancelled the running Inspection, or found none running
export type InspectionStop = { status: "stopped" } | { status: "idle" }

/**
 * Stops the Inspection an inspection Topic is running and waits a little for its workflow to write the failure.
 * A Topic with no Inspection running returns idle.
 */
export async function stopTopicInspection(topicId: string, expectedInspectionId?: string): Promise<InspectionStop> {
	// the Topic's running Inspection, if any
	const [runningInspection] = await db
		.select({ id: inspections.id })
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.status, "running"),
				expectedInspectionId ? eq(inspections.id, expectedInspectionId) : undefined,
			),
		)
	if (!runningInspection) {
		return { status: "idle" }
	}

	// the server accepts a cancel on a finished workflow, so read its status first
	const client = await getClient()
	const workflowHandle = client.workflow.getHandle(toInspectionWorkflowId(runningInspection.id))
	try {
		const { status } = await withClientDeadline(client, () => workflowHandle.describe())
		if (status.name !== "RUNNING") {
			return { status: "idle" }
		}

		// cancel the running workflow
		await withClientDeadline(client, () => workflowHandle.cancel())
	} catch (error) {
		// a workflow that is missing leaves nothing to cancel
		if (error instanceof WorkflowNotFoundError) {
			return { status: "idle" }
		}
		throw error
	}

	// the result rejects with the cancellation once the workflow wound down, or the wait ends first
	// A background revocation only needs cancellation acknowledged. The interactive stop waits for the result.
	if (!expectedInspectionId) {
		await Promise.race([workflowHandle.result().catch(() => undefined), Bun.sleep(STOP_WAIT_MS)])
	}
	return { status: "stopped" }
}
