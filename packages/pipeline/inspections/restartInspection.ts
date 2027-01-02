import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionStage,
	toInspectionKeptCents,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspectionGrant } from "@carlnotes/db/inspectionExecution"
import { inspections } from "@carlnotes/db/schema/inspections"
import { releaseUserSpendReservation, reserveWholeUserSpend } from "@carlnotes/models/spendReservations"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { and, eq, inArray } from "drizzle-orm"
import { isTemporalTransportFailure, readWorkflowStatus } from "../temporalClient"
import { startInspectionWorkflow, UNADMITTED_FINDING_BUDGET_CENTS } from "./dispatchInspection"
import { RECORDING_STAGES, renewInspectionRecordingReservation } from "./inspectionStages"

type RestartedInspection = {
	findingBudgetCents?: number | null
	readEstimateCents?: number | null
	customerHoldCents?: number
	inspectionId: string
	billedUserId: string
	inspectionKind: InspectionKind
	stage: InspectionStage
	cost: string
}

/**
 * Starts a running Inspection's workflow again under its own id, so it resumes what its row, snapshot, and checkpoint
 * stored. Renew the existing read allowance even if the billed user has crossed the soft Budget.
 * Keep the provider grant and the previously admitted spending limit. A confirmed failure releases the hold.
 */
export async function restartInspection({
	inspectionId,
	billedUserId,
	inspectionKind,
	stage,
	cost: recordedCostDollars,
	customerHoldCents,
	findingBudgetCents,
	readEstimateCents,
}: RestartedInspection): Promise<"restarted" | "rejected"> {
	// A dispatcher that stopped before admission has no authority to spend.
	if (findingBudgetCents === UNADMITTED_FINDING_BUDGET_CENTS) {
		return "rejected"
	}
	// Include spend already committed before the worker stopped.
	const reservationId = toInspectionWorkflowId(inspectionId)
	const spentCents = Math.ceil(Number(recordedCostDollars) * 100)
	// An own-key restart must still own the same grant and can reserve only media on the platform.
	if (customerHoldCents) {
		const providerGrant = await inspectionGrant(inspectionId)
		// A missing, replaced or smaller grant can't pay for the rest of the Inspection.
		if (
			!providerGrant ||
			providerGrant.ownerId !== billedUserId ||
			providerGrant.monthlyLimitCents < customerHoldCents
		) {
			return "rejected"
		}
	}
	// Count the cents that the rest of the Inspection needs beside the recorded spend.
	const reservedCents = restartReservationCents(
		{ inspectionKind, findingBudgetCents, readEstimateCents, stage, customerHoldCents },
		spentCents,
	)

	// Renew only the funds required for the current stage.
	if (RECORDING_STAGES.has(stage)) {
		await renewInspectionRecordingReservation({ inspectionId, billedUserId })
	} else if (
		reservedCents <= spentCents ||
		(await retryOperation({
			boundary: "reservation",
			operation: "hold",
			run: () =>
				reserveWholeUserSpend({
					userId: billedUserId,
					kind: "inspection",
					isSoftBudget: true,
					reservationId,
					maxDollars: customerHoldCents
						? INSPECTION_RECORDING_RESERVATION_CENTS / 100
						: (reservedCents - spentCents) / 100,
				}),
		})) === "rejected"
	) {
		return "rejected"
	}

	// Keep the renewed reservation until the workflow start is resolved.
	const restartLimit = toRestartLimit({ inspectionId, inspectionKind, findingBudgetCents, stage, reservedCents })
	try {
		if (restartLimit) {
			await writeRestartLimit(restartLimit)
		}
		await startInspectionWorkflow({
			inspectionId,
			reservedCents,
			scopedReads: findingBudgetCents != null || undefined,
		})
	} catch (error) {
		return resolveInspectionRestart({ error, reservationId, billedUserId, restartLimit })
	}
	return "restarted"
}

type InspectionRestartBudget = {
	inspectionId: string
	previousFindingBudgetCents: number
	fundedFindingBudgetCents: number
}

async function resolveInspectionRestart({
	error,
	reservationId,
	billedUserId,
	restartLimit,
}: {
	error: unknown
	reservationId: string
	billedUserId: string
	restartLimit?: InspectionRestartBudget
}): Promise<"restarted"> {
	// A lost reply can hide an active workflow. An unreadable status also leaves the hold intact.
	if ((await readWorkflowStatus(reservationId)) === "RUNNING") {
		return "restarted"
	}
	// A timed-out request can still arrive after the status lookup.
	if (isTemporalTransportFailure(error)) {
		throw error
	}
	// Restore only the cap this rejected start lowered. A later sweep will price its own renewal.
	try {
		if (restartLimit && restartLimit.fundedFindingBudgetCents !== restartLimit.previousFindingBudgetCents) {
			await writeRestartLimit({
				...restartLimit,
				previousFindingBudgetCents: restartLimit.fundedFindingBudgetCents,
				fundedFindingBudgetCents: restartLimit.previousFindingBudgetCents,
			})
		}
	} finally {
		// A closed Inspection can reject the restore after the start has already failed.
		await retryOperation({
			boundary: "reservation",
			operation: "releaseUserSpendReservation",
			run: () => releaseUserSpendReservation({ userId: billedUserId, reservationId }),
		})
	}
	throw error
}

function toRestartLimit({
	inspectionId,
	inspectionKind,
	findingBudgetCents,
	stage,
	reservedCents,
}: Pick<RestartedInspection, "inspectionId" | "inspectionKind" | "findingBudgetCents" | "stage"> & {
	reservedCents: number
}): InspectionRestartBudget | undefined {
	if (findingBudgetCents == null || RECORDING_STAGES.has(stage)) {
		return
	}
	const fundedFindingBudgetCents = Math.min(
		findingBudgetCents,
		Math.max(0, reservedCents - toInspectionKeptCents(inspectionKind)),
	)
	return { inspectionId, previousFindingBudgetCents: findingBudgetCents, fundedFindingBudgetCents }
}

async function writeRestartLimit({
	inspectionId,
	previousFindingBudgetCents,
	fundedFindingBudgetCents,
}: InspectionRestartBudget): Promise<void> {
	// A retry can see its own previous write after a lost database reply.
	const [fundedInspection] = await retryOperation({
		boundary: "postgres",
		operation: "renewFindingLimit",
		run: () =>
			db
				.update(inspections)
				.set({ findingBudgetCents: fundedFindingBudgetCents })
				.where(
					and(
						eq(inspections.id, inspectionId),
						eq(inspections.status, "running"),
						inArray(inspections.findingBudgetCents, [previousFindingBudgetCents, fundedFindingBudgetCents]),
					),
				)
				.returning({ id: inspections.id }),
	})
	if (!fundedInspection) {
		throw new Error("Inspection or its funding changed")
	}
}

function restartReservationCents(
	{
		inspectionKind,
		findingBudgetCents,
		readEstimateCents,
		stage,
		customerHoldCents,
	}: Pick<
		RestartedInspection,
		"inspectionKind" | "findingBudgetCents" | "readEstimateCents" | "stage" | "customerHoldCents"
	>,
	spentCents: number,
): number {
	// Separate the customer grant from the platform recording allowance.
	const restartCeilingCents =
		findingBudgetCents == null
			? toInspectionReservationCents(inspectionKind, readEstimateCents ?? undefined)
			: findingBudgetCents + toInspectionKeptCents(inspectionKind)
	// Restore the same approved read across worker restarts.
	return customerHoldCents
		? customerHoldCents + INSPECTION_RECORDING_RESERVATION_CENTS
		: RECORDING_STAGES.has(stage)
			? spentCents
			: restartCeilingCents
}
