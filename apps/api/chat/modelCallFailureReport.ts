import type { ModelCallFailure } from "@carlnotes/models/modelCallFailure"
import { reportError } from "@carlnotes/server/monitoring"

/**
 * Logs a failed model call, and reports it unless the key's budget is spent.
 */
export function reportModelCallFailure(modelCallFailure: ModelCallFailure, modelCall: string): void {
	console.error(`${modelCall} failed: ${modelCallFailure.reason}`)
	if (modelCallFailure.outcome === "budget-spent") {
		return
	}

	// report the failure under a fixed message per model call and outcome, with the reason in the extra fields
	reportError(new Error(`${modelCall} ${modelCallFailure.outcome}`), "chat", {
		modelCall,
		outcome: modelCallFailure.outcome,
		httpStatus: String(modelCallFailure.httpStatus ?? "none"),
		reason: modelCallFailure.reason,
	})
}
