import { STOP_INSPECTION_FINDING_PASS, toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import { WorkflowNotFoundError } from "@temporalio/client"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { getClient, withClientDeadline } from "../temporalClient"
import { UNADMITTED_FINDING_BUDGET_CENTS } from "./dispatchInspection"
import { recoverInterruptedInspection } from "./inspectionPublication"
import { endFailedInspection } from "./inspectionStages"

// how long a stop waits for Temporal to take the finding pass's signal
const STOP_SIGNAL_WAIT_MS = 2_000

// Report whether Stop reached a running Inspection.
export type InspectionStop = { status: "stopped" } | { status: "idle" }

/**
 * Requests an end to the finding pass or cancels a revoked or legacy Inspection.
 */
export async function stopTopicInspection(topicId: string, expectedInspectionId?: string): Promise<InspectionStop> {
	// the Topic's running Inspection, if any
	const [runningInspection] = await db
		.select({ id: inspections.id, revision: inspections.progressRevision, budget: inspections.findingBudgetCents })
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

	// Stop only the finding pass on new interactive reads. Revocation still cancels the workflow.
	if (!expectedInspectionId && runningInspection.budget != null) {
		return requestFindingStop(runningInspection.id, topicId)
	}
	// the server accepts a cancel on a finished workflow, so read its status first
	const finalizeMissing = async (): Promise<InspectionStop> => {
		// Finalize a stranded run under the same guard as a live cancellation.
		if (runningInspection.revision == null) {
			return { status: "idle" }
		}
		await finishMissingInspection(runningInspection.id)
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

	// the cancel is acknowledged. the workflow ends on its own
	return { status: "stopped" }
}

// Recover paid or reportable work first. An empty pre-pin run can end and release its hold.
async function finishMissingInspection(inspectionId: string): Promise<void> {
	if (!(await recoverInterruptedInspection(inspectionId, "stopped"))) {
		await endFailedInspection({ inspectionId, failureReason: "stopped", runningOnly: true })
	}
}

async function requestFindingStop(inspectionId: string, topicId: string): Promise<InspectionStop> {
	// Serialize Stop with model admission and the final accepted step.
	const [acceptedStop] = await retryOperation({
		boundary: "postgres",
		operation: "stopFindingPass",
		run: () =>
			db
				.update(inspections)
				.set({ stopRequestedAt: sql`coalesce(${inspections.stopRequestedAt},now())` })
				.where(
					and(
						eq(inspections.id, inspectionId),
						eq(inspections.topicId, topicId),
						eq(inspections.status, "running"),
						inArray(inspections.stage, ["pinning", "snapshotting", "reading", "finding"]),
						isNull(inspections.findingEndedAt),
					),
				)
				.returning({ budget: inspections.findingBudgetCents }),
	})
	if (!acceptedStop) {
		return { status: "idle" }
	}

	// The durable row remains authoritative if the signal is lost during a worker restart.
	async function wakeFinder(): Promise<void> {
		const workflowClient = await getClient()
		await withClientDeadline(workflowClient, () =>
			workflowClient.workflow.getHandle(toInspectionWorkflowId(inspectionId)).signal(STOP_INSPECTION_FINDING_PASS),
		)
	}
	// A confirmed missing workflow cannot drain the pass. Publish the durable work through stopped recovery.
	// A dispatcher still obtaining the initial reservation will observe the durable request at start.
	// a recovery that fails is reported, because it can fail after the response
	const finderWake = wakeFinder().catch(async (error: unknown) => {
		if (error instanceof WorkflowNotFoundError && acceptedStop.budget !== UNADMITTED_FINDING_BUDGET_CENTS) {
			await finishMissingInspection(inspectionId).catch((recoveryError) =>
				reportError(recoveryError, "inspection", { step: "stop", inspectionId }),
			)
		}
	})

	// return after a short wait. a slower signal and its recovery still finish behind the response
	await Promise.race([finderWake, Bun.sleep(STOP_SIGNAL_WAIT_MS)])
	return { status: "stopped" }
}

/** Check the durable request between turns, including the first retry after a provider outage. */
export async function isInspectionStopRequested(inspectionId: string): Promise<boolean> {
	const [inspectionRow] = await retryOperation({
		boundary: "postgres",
		operation: "readFindingStop",
		run: () =>
			db.select({ stoppedAt: inspections.stopRequestedAt }).from(inspections).where(eq(inspections.id, inspectionId)),
	})
	return Boolean(inspectionRow?.stoppedAt)
}
