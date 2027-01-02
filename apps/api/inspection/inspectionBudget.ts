import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { loadUnreservedBudgetCents } from "@carlnotes/models/spendReservations"

/**
 * Returns the available Budget in cents of the person who starts an Inspection on the platform's models and pays for it.
 * Returns null on an own key.
 */
export async function loadRemainingInspectionBudgetCents(
	userId: string,
	inspectionPayer: InspectionPayer,
): Promise<number | null> {
	return inspectionPayer === "platform" ? loadUnreservedBudgetCents(userId).catch(() => null) : null
}

/**
 * Returns the amount over the Budget if the person's balance is known.
 */
export function toInspectionBudgetOverage(
	remainingCents: number | null,
	estimateCents: number,
): { overBudgetCents?: number } {
	return remainingCents !== null && remainingCents < estimateCents
		? { overBudgetCents: estimateCents - remainingCents }
		: {}
}
