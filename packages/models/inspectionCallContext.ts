// Track physical requests below SDK retries. No request, response body, URL or header bag reaches storage.
import { AsyncLocalStorage } from "node:async_hooks"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { type InspectionProvider, toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import type { saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"

// The Inspection, role, payer, model, and kind that an activity's calls run under.
export type InspectionCallContext = Pick<InspectionModelAttempt, "inspectionId" | "role"> & {
	inspectionPayer: InspectionModelAttempt["payer"]
	customerProvider?: InspectionProvider
	inspectionModel: InspectionModel
	inspectionKind?: InspectionKind
	includesSecurity?: boolean
	fixtureAnalyzer?: InspectionModel
	// The recorder, the nested step and its subject, and the attempt that completed.
	save: typeof saveInspectionAttempt
	step?: number
	subject?: string
	completed?: InspectionModelAttempt
	rejectedAttemptCostDollars?: number
	resultKey?: string
	parallelGroup?: string
	scriptReservationOwnerId?: string
	verificationBudget?: { remainingDollars: number; holds?: Set<Promise<void>> }
}

// Keep each activity’s model and payer together.
export const inspectionCallContext = new AsyncLocalStorage<InspectionCallContext>()

/**
 * Returns the bound activity's model, so nested steps and retries use the same one, or else the kind's default model.
 */
export function currentInspectionModel(inspectionKind?: InspectionKind): InspectionModel {
	const inspectionCallScope = inspectionCallContext.getStore()
	// Bypass reader overrides for Security.
	return (
		inspectionCallScope?.inspectionModel ??
		(inspectionKind === "security"
			? "anthropicStandard"
			: toDefaultInspectionModel(inspectionKind ?? inspectionCallScope?.inspectionKind, defaultInspectionModel()))
	)
}
