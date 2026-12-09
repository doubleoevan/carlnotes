// an Inspection's spend: each paid call's cost is added to `inspections.cost`, which the owner's monthly spend counts,
// and the reservation is replaced in the same step by the reserved amount less that cost, so a cost is never counted
// twice. the Budget of the finding pass and the shared limit of the architecture read and the rechecks are read here

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_KINDS,
	INSPECTION_RECORDING_RESERVATION_CENTS,
	toInspectionKeptCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { replaceUserSpendReservation } from "@carlnotes/models/spendReservations"
import { eq, sql } from "drizzle-orm"

// an Inspection a charge bills: its row, its owner, and the cents its start reserved
export type InspectionCharge = { inspectionId: string; ownerId: string; reservedCents: number }

/**
 * Adds a paid call's dollars to the Inspection's cost and replaces its reservation by the reserved amount less the
 * cost, so the owner's budget counts the call once. A charge of nothing writes nothing.
 */
export async function chargeInspection({
	inspectionId,
	ownerId,
	reservedCents,
	dollars,
	isPlatformContext = false,
}: InspectionCharge & { dollars: number; isPlatformContext?: boolean }): Promise<void> {
	// the cost after the charge, as the row stores it
	if (dollars <= 0) {
		return
	}
	const [chargedRow] = await db
		.update(inspections)
		.set({ cost: sql`${inspections.cost} + ${dollars.toFixed(6)}` })
		.where(
			sql`${eq(inspections.id, inspectionId)} and (${isPlatformContext} or ${inspections.inspectionPayer}='platform')`,
		)
		.returning({
			cost: inspections.cost,
			status: inspections.status,
			usesFreePublicInspectionAllowance: inspections.usesFreePublicInspectionAllowance,
		})

	// the reservation holds what the reserved amount has left
	if (chargedRow?.status !== "running" || chargedRow.usesFreePublicInspectionAllowance) {
		return
	}
	const leftDollars = Math.max(0, reservedCents / 100 - Number(chargedRow.cost))
	const reservationId = toInspectionWorkflowId(inspectionId)
	await replaceUserSpendReservation({
		userId: ownerId,
		kind: "inspection",
		reservationId,
		maxDollars: leftDollars,
		onlyIfHeld: true,
	})
}

/**
 * Returns the finding pass's Budget in cents: the lower of the kind's pass limit and the reserved amount less what the
 * architecture read, the rechecks, and the recording keep.
 */
export function toFindingPassBudgetCents(inspectionKind: InspectionKind, reservedCents: number): number {
	const { passCentLimit } = INSPECTION_KINDS[inspectionKind]
	return Math.max(0, Math.min(passCentLimit, reservedCents - toInspectionKeptCents(inspectionKind)))
}

/**
 * Returns the limit in cents that the architecture read and the rechecks share: the lower of the kind's limit and what
 * the reservation has left above the recording's cents once the Inspection has spent what it has.
 */
export function toArchitectureAndRecheckLimitCents({
	inspectionKind,
	reservedCents,
	spentCents,
}: {
	inspectionKind: InspectionKind
	reservedCents: number
	spentCents: number
}): number {
	const leftCents = reservedCents - spentCents - INSPECTION_RECORDING_RESERVATION_CENTS
	return Math.max(0, Math.min(INSPECTION_KINDS[inspectionKind].architectureAndRecheckCentLimit, leftCents))
}
