import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionFailureReason,
	toInspectionReservationCents,
	toInspectionStartCents,
} from "@carlnotes/contracts/inspections"
import {
	INSPECTION_TASK_QUEUE,
	INSPECTION_WORKFLOW,
	type InspectionWorkflowInput,
	toInspectionWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { reserveInspectionModels } from "@carlnotes/db/inspectionExecution"
import { inspections } from "@carlnotes/db/schema/inspections"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import {
	loadUnreservedBudgetCents,
	releaseUserSpendReservation,
	reserveWholeUserSpend,
} from "@carlnotes/models/spendReservations"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { recordInspectionMeasurements } from "@carlnotes/server/monitoringTracing"
import { and, eq } from "drizzle-orm"
import { isTemporalTransportFailure, readWorkflowStatus, startWorkflowOnce } from "../temporalClient"
import { closeInspectionStage } from "./inspectionMeasurements"
import type { InspectionStartResult, RunningInspectionRow } from "./startInspection"

type StartedInspection = Pick<RunningInspectionRow, "topicId" | "ownerId" | "inspectionKind" | "readMode"> & {
	inspectionId: string
	estimateCents: number
}

// The workflow manages a combined limit. Only the platform portion goes into its monthly spend reservation.
async function holdInspectionSpend(
	{ inspectionId, ownerId, inspectionKind, estimateCents, readMode }: StartedInspection,
	reservationId: string,
): Promise<{ reservedCents: number; reservation: Awaited<ReturnType<typeof reserveWholeUserSpend>> }> {
	const availableCents = await loadUnreservedBudgetCents(ownerId)
	const minimumStartCents = toInspectionStartCents(inspectionKind, estimateCents)
	// Fund the changed selection and rechecks without holding the whole monthly fund for a small incremental read.
	const fullReservationCents = toInspectionReservationCents(inspectionKind)
	const maximumReservationCents =
		readMode === "incremental"
			? Math.min(fullReservationCents, minimumStartCents + estimateCents)
			: fullReservationCents
	const recordingReservationCents = INSPECTION_RECORDING_RESERVATION_CENTS
	const customerHoldCents = await reserveInspectionModels(
		inspectionId,
		ownerId,
		maximumReservationCents - recordingReservationCents,
		minimumStartCents - recordingReservationCents,
	)
	const platformHoldCents =
		customerHoldCents === null ? Math.min(maximumReservationCents, availableCents) : recordingReservationCents
	const reservedCents = platformHoldCents + (customerHoldCents ?? 0)
	const reservation =
		customerHoldCents !== 0 &&
		availableCents >= (customerHoldCents === null ? minimumStartCents : recordingReservationCents)
			? await reserveWholeUserSpend({
					userId: ownerId,
					kind: "inspection",
					reservationId,
					maxDollars: platformHoldCents / 100,
				})
			: "rejected"
	return { reservedCents, reservation }
}

/**
 * Reserves a started Inspection's spend and starts its workflow. A rejected reservation marks the row failed and is
 * refused as short, and a workflow that does not start marks the row failed and releases the reservation.
 */
export async function reserveAndStartInspection(started: StartedInspection): Promise<InspectionStartResult> {
	// Use the workflow ID to reconcile ambiguous starts without reserving twice.
	const { inspectionId, topicId, ownerId, inspectionKind, estimateCents } = started
	const reservationId = toInspectionWorkflowId(inspectionId)
	let reservedCents: number
	let reservation: Awaited<ReturnType<typeof reserveWholeUserSpend>>

	// hold the estimated spend before dispatch
	try {
		const inspectionReservation = await holdInspectionSpend(started, reservationId)
		reservedCents = inspectionReservation.reservedCents
		reservation = inspectionReservation.reservation
	} catch (error) {
		// A failed Redis response can arrive after Redis acquired the reservation.
		reportError(error, "inspection", { inspectionId })
		return failUnstartedInspection({ inspectionId, topicId, ownerId, failureReason: "reservationRejected" })
	}

	// a reservation that another paid action took first fails the row, with the cents now short
	if (reservation === "rejected") {
		await failInspection({ inspectionId, topicId, failureReason: "reservationRejected" })
		const shortCents =
			toInspectionStartCents(inspectionKind, estimateCents) - (await loadUnreservedBudgetCents(ownerId))
		return { status: "refused", refusal: "short", ...(shortCents > 0 ? { shortCents } : {}) }
	}

	// the workflow. one that does not start fails the row and releases the reservation
	try {
		await startInspectionWorkflow({ inspectionId, reservedCents })
	} catch (error) {
		reportError(error, "inspection", { inspectionId })
		// A deadline can hide a successful start. Keep its reservation until Temporal confirms the id is absent.
		let workflowStatus: string | null
		try {
			workflowStatus = await readWorkflowStatus(reservationId)
		} catch (statusError) {
			// The reaper reconciles the row once Temporal answers again.
			reportError(statusError, "inspection", { inspectionId })
			return { status: "unavailable" }
		}
		if (workflowStatus === null) {
			// A timed-out start may still reach Temporal after this lookup. Let the reaper reconcile it.
			if (isTemporalTransportFailure(error)) {
				return { status: "unavailable" }
			}
			return failUnstartedInspection({ inspectionId, topicId, ownerId, failureReason: "workflowStartFailed" })
		}
	}

	// the Topic's status read shows the new Inspection on the next poll
	await clearStatusReads("inspection", topicId)
	return { status: "started", inspectionId }
}

// Neither cleanup depends on the other. Report each failure and let the reaper recover an unwritten row.
async function failUnstartedInspection({
	inspectionId,
	topicId,
	ownerId,
	failureReason,
}: Pick<StartedInspection, "inspectionId" | "topicId" | "ownerId"> & {
	failureReason: InspectionFailureReason
}): Promise<InspectionStartResult> {
	const results = await Promise.allSettled([
		failInspection({ inspectionId, topicId, failureReason }),
		releaseUserSpendReservation({ userId: ownerId, reservationId: toInspectionWorkflowId(inspectionId) }),
	])
	for (const result of results) {
		if (result.status === "rejected") {
			reportError(result.reason, "inspection", { inspectionId })
		}
	}
	return { status: "unavailable" }
}

/**
 * Starts an Inspection's workflow on its queue under its own id, which a second start of one row finds already started.
 */
export async function startInspectionWorkflow(workflowInput: InspectionWorkflowInput): Promise<void> {
	await startWorkflowOnce({
		workflow: INSPECTION_WORKFLOW,
		taskQueue: INSPECTION_TASK_QUEUE,
		workflowId: toInspectionWorkflowId(workflowInput.inspectionId),
		args: [workflowInput],
	})
}

/**
 * Marks an Inspection failed with its reason, keeping the stage it reached, and clears the Topic's status read.
 */
export async function failInspection({
	inspectionId,
	topicId,
	failureReason,
}: {
	inspectionId: string
	topicId: string
	failureReason: InspectionFailureReason
}): Promise<void> {
	// close the active stage only on a running inspection
	const [failedInspectionRow] = await db
		.update(inspections)
		.set({ status: "failed", failureReason, stageDurationsMs: closeInspectionStage() })
		.where(and(eq(inspections.status, "running"), eq(inspections.id, inspectionId)))
		.returning({ durations: inspections.stageDurationsMs })

	// report the outcome only when this write changed the inspection
	if (failedInspectionRow) {
		recordInspectionMeasurements(failedInspectionRow.durations ?? {})
		trackBotEvent(failureReason === "stopped" ? "inspection_stopped" : "inspection_failed", "worker", {
			entryPoint: "worker",
			reason: failureReason,
			inspectionId,
		})
	}
	await clearStatusReads("inspection", topicId)
}
