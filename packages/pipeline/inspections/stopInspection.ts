import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { WorkflowNotFoundError } from "@temporalio/client"
import { and, eq } from "drizzle-orm"
import { getClient, withClientDeadline } from "../temporalClient"
import { recoverInterruptedInspection } from "./inspectionPublication"
import { endFailedInspection } from "./inspectionStages"

// bound the wait for publication or a zero-spend failure
const STOP_WAIT_MS = 20_000

// a stop that cancelled the running Inspection, or found none running
export type InspectionStop = { status: "stopped" } | { status: "idle" }

/**
 * Stops an Inspection and waits briefly for the workflow to publish paid work or record a zero-spend failure.
 * A Topic with no Inspection running returns idle.
 */
export async function stopTopicInspection(topicId: string, expectedInspectionId?: string): Promise<InspectionStop> {
	// the Topic's running Inspection, if any
	const [runningInspection] = await db
		.select({ id: inspections.id, revision: inspections.progressRevision })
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
	const finalizeMissing = async (): Promise<InspectionStop> => {
		// Finalize a stranded run under the same guard as a live cancellation.
		if (runningInspection.revision == null) {
			return { status: "idle" }
		}
		// fail only a genuinely empty run.
		if (!(await recoverInterruptedInspection(runningInspection.id, "stopped"))) {
			await endFailedInspection({ inspectionId: runningInspection.id, failureReason: "stopped" })
		}
		return { status: "stopped" }
	}
	// ask Temporal about the existing workflow before finalizing.
	const client = await getClient()
	const workflowHandle = client.workflow.getHandle(toInspectionWorkflowId(runningInspection.id))
	try {
		const { status } = await withClientDeadline(client, () => workflowHandle.describe())
		if (status.name !== "RUNNING") {
			return finalizeMissing()
		}

		// cancel the running workflow
		await withClientDeadline(client, () => workflowHandle.cancel())
	} catch (error) {
		// a workflow that is missing leaves nothing to cancel
		if (error instanceof WorkflowNotFoundError) {
			return finalizeMissing()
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
