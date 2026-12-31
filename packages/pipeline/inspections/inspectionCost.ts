// an Inspection's spend: each paid call's cost is added to `inspections.cost`, which the owner's monthly spend counts,
// and the reservation is replaced in the same step by the reserved amount less that cost, so a cost is never counted
// twice. the Budget of the finding pass and the shared limit of the architecture read and the checks are read here

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toFindingLimitCents } from "@carlnotes/contracts/inspectionEstimates"
import {
	INSPECTION_KINDS,
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionGap,
	toInspectionKeptCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { unsettledInspectionDollars } from "@carlnotes/models/inspectionModelCalls"
import { replaceUserSpendReservation } from "@carlnotes/models/spendReservations"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { and, eq, sql } from "drizzle-orm"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { mergeInspectionGaps, remainingPlatformDollars } from "./inspectionProgress"

// an Inspection a charge bills: its row, its owner, and the cents its start reserved
export type InspectionCharge = { inspectionId: string; ownerId: string; reservedCents: number }

/**
 * Applies the charge once, retaining keyed work even when the call costs zero dollars.
 */
export async function chargeInspection({
	inspectionId,
	ownerId,
	reservedCents,
	dollars,
	isPlatformContext = false,
	stepKey,
	payload,
	gap,
}: InspectionCharge & {
	dollars: number
	isPlatformContext?: boolean
	stepKey?: string
	payload?: unknown
	gap?: InspectionGap
}): Promise<void> {
	// the cost after the charge, as the row stores it
	if (dollars <= 0 && !stepKey) {
		return
	}
	// claim retryable work and its debit together.
	const chargeKey = stepKey ?? (inspectionAttempt.getStore() ? `legacy:${crypto.randomUUID()}` : undefined)
	const [chargedRow] = chargeKey
		? await recordInspectionStepCharge(
				inspectionId,
				chargeKey,
				!stepKey || isPlatformContext ? dollars : unsettledInspectionDollars(dollars),
				isPlatformContext,
				payload,
				gap,
			)
		: await db
				.update(inspections)
				.set({ cost: sql`${inspections.cost} + ${dollars.toFixed(6)}` })
				.where(
					sql`${eq(inspections.id, inspectionId)} and (${isPlatformContext} or ${inspections.inspectionPayer}='platform')`,
				)
				.returning({ cost: inspections.cost, status: inspections.status, inspectionPayer: inspections.inspectionPayer })

	// the reservation holds what the reserved amount has left
	if (chargedRow?.status !== "running") {
		return
	}
	const remainingDollars = remainingPlatformDollars(chargedRow.inspectionPayer, reservedCents, Number(chargedRow.cost))
	const reservationId = toInspectionWorkflowId(inspectionId)
	await retryOperation({
		boundary: "reservation",
		operation: "replace",
		run: () =>
			replaceUserSpendReservation({
				userId: ownerId,
				kind: "inspection",
				reservationId,
				maxDollars: remainingDollars,
				onlyIfHeld: true,
			}),
	})
}

/**
 * Limit the finding pass to its admitted funds, preserving the original ceiling on a restart.
 */
export function toInspectionFindingPassBudgetCents(
	inspectionKind: InspectionKind,
	reservedCents: number,
	estimateCents?: number | null,
	admittedCents?: number | null,
): number {
	// Keep all three ceilings, even when a resumed run has a larger reservation.
	const fundedCents = reservedCents - toInspectionKeptCents(inspectionKind)
	const limitCents = estimateCents == null && admittedCents != null ? admittedCents : toFindingLimitCents(estimateCents)
	return Math.max(0, Math.min(limitCents, admittedCents ?? limitCents, fundedCents))
}

/**
 * Returns the limit in cents that the architecture read and the checks of the findings share: the minimum and the cents
 * of each finding to check, or the larger limit that an earlier step saved. It never passes what the reservation has
 * left above the recording's cents.
 */
export function toArchitectureAndCheckLimitCents({
	inspectionKind,
	reservedCents,
	checkpoint: { pass, architecture, rechecks, guidanceDollars = 0 },
	checkedFindingCount = pass.findings.length,
	contextDollars = 0,
	chargedDollars = 0,
}: {
	inspectionKind: InspectionKind
	reservedCents: number
	checkpoint: InspectionCheckpoint
	checkedFindingCount?: number
	contextDollars?: number
	// the row's cost, which includes paid turns whose checkpoint upload may have failed
	chargedDollars?: number
}): number {
	// what the reservation has left once the rest of the Inspection has spent what it has
	const sharedSpentDollars = (architecture?.dollars ?? 0) + (rechecks?.spentDollars ?? 0) + guidanceDollars
	const otherSpentDollars = Math.max(pass.spentDollars + contextDollars, chargedDollars - sharedSpentDollars)
	const remainingReservationCents =
		reservedCents - Math.ceil(otherSpentDollars * 100) - INSPECTION_RECORDING_RESERVATION_CENTS

	// the minimum with each finding's check added, or the limit that an earlier step saved
	const { architectureAndCheckMinimumCents, checkCentsPerFinding } = INSPECTION_KINDS[inspectionKind]
	const findingsLimitCents = architectureAndCheckMinimumCents + checkedFindingCount * checkCentsPerFinding
	const savedLimitCents = Math.round((architecture?.sharedLimitDollars ?? 0) * 100)
	return Math.max(0, Math.min(Math.max(findingsLimitCents, savedLimitCents), remainingReservationCents))
}

/** Reuse a completed auxiliary call after a failure or a lost activity result. */
export async function readInspectionStep<T>(inspectionId: string, stepKey: string): Promise<T | undefined> {
	const [inspectionStep] = await db
		.select({ payload: inspectionSteps.payload })
		.from(inspectionSteps)
		.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, stepKey)))
	return inspectionStep?.payload as T | undefined
}

async function recordInspectionStepCharge(
	inspectionId: string,
	stepKey: string,
	dollars: number,
	isPlatformContext: boolean,
	payload: unknown,
	gap?: InspectionGap,
): Promise<{ cost: string; status: string; inspectionPayer: string }[]> {
	return db.transaction(async (transaction) => {
		// fence an already finished or detached Inspection under the row lock.
		const [inspectionRow] = await transaction
			.select({
				topicId: inspections.topicId,
				inspectionPayer: inspections.inspectionPayer,
				...(gap ? { reportGaps: inspections.reportGaps } : {}),
				cost: inspections.cost,
				status: inspections.status,
				stage: inspections.stage,
			})
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")
		// reject a late debit after the run has closed.
		if (!inspectionRow?.topicId || !(inspectionRow.status === "running" || inspectionRow.stage === "recording")) {
			return []
		}
		// use the stored payer and claim the auxiliary charge once.
		const platformCostDollars = (
			isPlatformContext || inspectionRow.inspectionPayer === "platform" ? dollars : 0
		).toFixed(6)
		const [stepClaim] = await transaction
			.insert(inspectionSteps)
			.values({
				inspectionId,
				topicId: inspectionRow.topicId,
				stepKey,
				cost: platformCostDollars,
				payload: payload ?? true,
				revision: 0,
			})
			.onConflictDoNothing()
			.returning({ stepKey: inspectionSteps.stepKey })
		// reconcile a previously committed charge after a lost acknowledgement.
		if (!stepClaim) {
			return [inspectionRow]
		}
		// commit the payload and the accounting change together.
		return transaction
			.update(inspections)
			.set({
				cost: sql`${inspections.cost}+${platformCostDollars}`,
				...(gap ? { reportGaps: mergeInspectionGaps(inspectionRow.reportGaps, [gap]) } : {}),
			})
			.where(eq(inspections.id, inspectionId))
			.returning({ cost: inspections.cost, status: inspections.status, inspectionPayer: inspections.inspectionPayer })
	})
}
