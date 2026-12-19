import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { loadUnreservedBudgetCents } from "@carlnotes/models/spendReservations"

/**
 * Returns the owner’s available Budget in cents for a platform-paid Inspection.
 */
export async function loadRemainingInspectionBudgetCents(
	userId: string,
	ownerId: string,
	inspectionPayer: InspectionPayer,
): Promise<number | null> {
	return userId === ownerId && inspectionPayer === "platform"
		? loadUnreservedBudgetCents(ownerId).catch(() => null)
		: null
}

/**
 * Returns the amount over the Budget when the owner has a known balance.
 */
export function toInspectionBudgetOverage(
	remainingCents: number | null,
	estimateCents: number,
): { overBudgetCents?: number } {
	return remainingCents !== null && remainingCents < estimateCents
		? { overBudgetCents: estimateCents - remainingCents }
		: {}
}
