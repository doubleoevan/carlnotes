import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"

/**
 * Lists the serving models and counts calls outside the expected aliases or served by a different model.
 */
export function toInspectionModelCallReport({
	attempts,
	inspectionKind,
	inspectionModel,
}: {
	attempts: InspectionModelAttempt[]
	inspectionKind: InspectionKind
	inspectionModel?: InspectionModel
}): { modelIds: string[]; otherModelCallCount: number } {
	const modelAliases = toInspectionModelAliases(inspectionKind, inspectionModel)
	const inspectionModelAliases = Object.values(modelAliases)
	const modelFamily =
		inspectionModel === "anthropicPremium" ? "fable" : inspectionModel === "anthropicStandard" ? "opus" : undefined
	// Check the model returned by the provider, including package ranking and verification.
	const unexpectedAttempts = attempts.filter((modelAttempt) => {
		if (!inspectionModelAliases.includes(modelAttempt.alias)) {
			return true
		}
		// Leave the independent finding title route in place.
		if (
			!modelFamily ||
			modelAttempt.status !== "succeeded" ||
			modelAttempt.alias === modelAliases.inspectionFindingTitles
		) {
			return false
		}
		// Verify the actual serving model after checking its alias.
		return !modelAttempt.modelId?.toLowerCase().includes(modelFamily)
	})
	return {
		modelIds: [...new Set(attempts.map((attempt) => attempt.modelId ?? attempt.alias))],
		otherModelCallCount: unexpectedAttempts.length,
	}
}
