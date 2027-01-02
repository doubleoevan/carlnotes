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
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import {
	inspectionModelCalls,
	inspectionReportedFindings,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import {
	loadUnreservedBudgetCents,
	releaseUserSpendReservation,
	reserveWholeUserSpend,
} from "@carlnotes/models/spendReservations"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { isInspectionEnrichmentQueueEnabled } from "@carlnotes/server/inspectionSettings"
import { captureInspectionEnding, reportError } from "@carlnotes/server/monitoring"
import { recordInspectionMeasurements } from "@carlnotes/server/monitoringTracing"
import { areRecordingQueuesEnabled } from "@carlnotes/server/podcastEpisodeSettings"
import { and, eq, sql } from "drizzle-orm"
import { isTemporalTransportFailure, readWorkflowStatus, startWorkflowOnce } from "../temporalClient"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { closeInspectionStage } from "./inspectionMeasurements"
import type { InspectionStartResult, RunningInspectionRow } from "./startInspection"

// Reserve zero for an admitted pass that has exhausted its finder allowance.
export const UNADMITTED_FINDING_BUDGET_CENTS = -1

type StartedInspection = Pick<RunningInspectionRow, "topicId" | "billedUserId" | "inspectionKind" | "readMode"> & {
	inspectionId: string
	estimateCents: number
}

// The workflow manages a combined limit. Only the platform portion goes into its monthly spend reservation.
async function holdInspectionSpend(
	{ inspectionId, billedUserId, inspectionKind, estimateCents, readMode }: StartedInspection,
	reservationId: string,
): Promise<{ reservedCents: number; reservation: Awaited<ReturnType<typeof reserveWholeUserSpend>> }> {
	// Preserve the customer provider limit separately from the monthly Budget.
	const minimumStartCents = toInspectionStartCents(inspectionKind, estimateCents)
	// Fund the changed selection and rechecks without holding the whole monthly fund for a small incremental read.
	const maximumReservationCents = toInspectionReservationCents(inspectionKind, estimateCents, readMode)
	const recordingReservationCents = INSPECTION_RECORDING_RESERVATION_CENTS
	const customerHoldCents = await reserveInspectionModels(
		inspectionId,
		billedUserId,
		maximumReservationCents - recordingReservationCents,
		Math.min(maximumReservationCents, minimumStartCents) - recordingReservationCents,
	)
	// Limit new holds to available funds and check the balance atomically when reserving.
	const platformHoldCents =
		customerHoldCents === null
			? Math.min(maximumReservationCents, await loadUnreservedBudgetCents(billedUserId))
			: recordingReservationCents
	const reservedCents = platformHoldCents + (customerHoldCents ?? 0)
	// Admit only a funded reservation across both payers.
	const reservation =
		customerHoldCents !== 0 && reservedCents >= minimumStartCents
			? await retryOperation({
					boundary: "reservation",
					operation: "hold",
					run: () =>
						reserveWholeUserSpend({
							userId: billedUserId,
							kind: "inspection",
							reservationId,
							maxDollars: platformHoldCents / 100,
						}),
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
	const { inspectionId, topicId, billedUserId, inspectionKind, estimateCents } = started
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
		return failUnstartedInspection({ inspectionId, topicId, billedUserId, failureReason: "reservationRejected" })
	}

	// Keep the owner's platform balance private when a customer provider limit blocks the read.
	if (reservation === "rejected") {
		await failInspection({ inspectionId, topicId, failureReason: "reservationRejected" })
		return { status: "refused", refusal: "short" }
	}

	// the workflow. one that does not start fails the row and releases the reservation
	try {
		// Freeze the funded ceiling before any worker can authorize a step.
		const findingBudgetCents = toInspectionFindingPassBudgetCents(inspectionKind, reservedCents, estimateCents)
		const [admittedInspection] = await retryOperation({
			boundary: "postgres",
			operation: "pinInspectionBudget",
			run: () =>
				db
					.update(inspections)
					.set({ findingBudgetCents, readEstimateCents: estimateCents })
					.where(
						and(
							eq(inspections.id, inspectionId),
							eq(inspections.status, "running"),
							sql`(${inspections.findingBudgetCents} = ${UNADMITTED_FINDING_BUDGET_CENTS} or ${inspections.findingBudgetCents} is null or ${inspections.findingBudgetCents} = ${findingBudgetCents})`,
						),
					)
					.returning({ id: inspections.id }),
		})
		if (!admittedInspection) {
			return { status: "unavailable" }
		}
		await startInspectionWorkflow({ inspectionId, reservedCents, scopedReads: true })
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
			return failUnstartedInspection({ inspectionId, topicId, billedUserId, failureReason: "workflowStartFailed" })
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
	billedUserId,
	failureReason,
}: Pick<StartedInspection, "inspectionId" | "topicId" | "billedUserId"> & {
	failureReason: InspectionFailureReason
}): Promise<InspectionStartResult> {
	const results = await Promise.allSettled([
		failInspection({ inspectionId, topicId, failureReason }),
		retryOperation({
			boundary: "reservation",
			operation: "release",
			run: () =>
				releaseUserSpendReservation({ userId: billedUserId, reservationId: toInspectionWorkflowId(inspectionId) }),
		}),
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
		args: [
			{
				...workflowInput,
				...(isInspectionEnrichmentQueueEnabled() ? { useEnrichmentQueue: true } : {}),
				...(areRecordingQueuesEnabled() ? { useRecordingQueues: true } : {}),
			},
		],
	})
}

/**
 * Returns whether this writer closed the running Inspection. Only the winner may release its reservation.
 */
export async function failInspection({
	inspectionId,
	topicId,
	failureReason,
}: {
	inspectionId: string
	topicId: string
	failureReason: InspectionFailureReason
}): Promise<boolean> {
	// close the active stage only on a running inspection
	const failedInspectionRow = await db.transaction(async (transaction) => {
		// order failure after any dispatch and cursor commit already holding the Inspection.
		const [currentInspection] = await transaction
			.select({ revision: inspections.progressRevision, packages: inspections.inspectionPackageChanges })
			.from(inspections)
			.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
			.for("update")
		if (!currentInspection) {
			return
		}
		// preserve free completed work and any portion already covered.
		if (currentInspection.revision != null) {
			const [cursorRow] = await transaction
				.select({ payload: inspectionSteps.payload })
				.from(inspectionSteps)
				.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, "cursor")))
			// Inspect the encrypted cursor under the same lock.
			const findingPass = (cursorRow?.payload as InspectionCheckpoint | undefined)?.pass
			// keep a completed free pass or any covered work available for publication.
			if (
				findingPass?.ending?.status === "finished" ||
				findingPass?.coveredPaths?.length ||
				(cursorRow?.payload as { coverage?: { coveredPaths?: unknown[] } } | undefined)?.coverage?.coveredPaths
					?.length ||
				// Include free Tech Stack results in recovery.
				currentInspection.packages?.rows.length
			) {
				return
			}
		}
		// recheck both ledgers and unsettled attempts under the same lock.
		const [failureUpdate] = await transaction
			.update(inspections)
			.set({ status: "failed", failureReason, stageDurationsMs: closeInspectionStage(), terminalEventSent: true })
			.where(
				and(
					eq(inspections.status, "running"),
					eq(inspections.id, inspectionId),
					// fence a late failure behind any progress or usage that now requires publication.
					sql`(${inspections.progressRevision} is null or (
				${inspections.cost}=0 and ${inspections.customerModelCents}=0 and ${inspections.findingsWrittenAt} is null
				and not exists (select 1 from ${inspectionReportedFindings} where ${inspectionReportedFindings.inspectionId}=${inspections.id})
				and not exists (select 1 from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspections.id}
					and (${inspectionModelCalls.pendingCents}>0 or ${inspectionModelCalls.measurement}->>'status'='pending'))
			))`,
				),
			)
			.returning({
				durations: inspections.stageDurationsMs,
				kind: inspections.inspectionKind,
				cost: inspections.cost,
				customer: inspections.customerModelCents,
			})

		// have the next sweep check the Topic's repository
		if (failureUpdate) {
			await transaction
				.update(inspectionRepositories)
				.set({ nextInspectionCheckAt: new Date() })
				.where(eq(inspectionRepositories.topicId, topicId))
		}
		return failureUpdate
	})

	// report the outcome only when this write changed the inspection
	if (failedInspectionRow) {
		captureInspectionEnding({
			reason: failureReason,
			kind: failedInspectionRow.kind,
			dollars: Number(failedInspectionRow.cost) + failedInspectionRow.customer / 100,
		})
		recordInspectionMeasurements(failedInspectionRow.durations ?? {})
		trackBotEvent(failureReason === "stopped" ? "inspection_stopped" : "inspection_failed", "worker", {
			entryPoint: "worker",
			reason: failureReason,
			inspectionId,
		})
	}
	await clearStatusReads("inspection", topicId)
	return Boolean(failedInspectionRow)
}
