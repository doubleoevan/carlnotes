import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { canDecideFinding, findingDecisionModel, isFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { inspectionOpusFallbackAlias, toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"

/** Verify the failed attempts on this call before crediting a 5.5 recovery to its original route. */
export function requestedInspectionAlias(row: InspectionModelAttempt, attempts: InspectionModelAttempt[]): string {
	if (
		!row.opusFallback ||
		row.alias !== inspectionOpusFallbackAlias(row.effort) ||
		inspectionOpusVersion(row.modelId) !== "5-5"
	) {
		return row.alias
	}
	// Match earlier 5.6 rejections for this logical call, role and subject.
	const priorRejections = attempts.filter(
		(receipt) =>
			receipt.inspectionId === row.inspectionId &&
			receipt.logicalCallId === row.logicalCallId &&
			receipt.role === row.role &&
			receipt.subject === row.subject &&
			// match only earlier rejections of this logical request
			receipt.attempt < row.attempt &&
			receipt.stopReason === row.opusFallback &&
			receipt.status === "failed" &&
			inspectionOpusVersion(receipt.modelId) === "5-6",
	)
	// Require both primary attempts for a schema recovery and one for a refusal.
	const expectedRejectionCount = row.opusFallback === "schema_enforcement_failed" ? 2 : 1
	const originalAlias = priorRejections[0]?.alias
	return originalAlias &&
		priorRejections.length === expectedRejectionCount &&
		priorRejections.every((attempt) => attempt.alias === originalAlias)
		? originalAlias
		: row.alias
}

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
}): { modelIds: string[]; otherModelCallCount: number; decisionModels: Record<string, string[]> } {
	const modelAliases = toInspectionModelAliases(inspectionKind, inspectionModel)
	const inspectionModelAliases = Object.values(modelAliases)
	const modelFamily =
		inspectionModel === "anthropicPremium" ? "fable" : inspectionModel === "anthropicStandard" ? "opus" : undefined
	// Check the model returned by the provider, including package ranking and verification.
	const decisionAlias = toInspectionModelAliases(inspectionKind, findingDecisionModel(inspectionKind)).inspection
	const decisionModels: Record<string, string[]> = {}
	const unexpectedAttempts = attempts.filter((modelAttempt) => {
		const requested = requestedInspectionAlias(modelAttempt, attempts)
		// Pin rejection-capable roles even when discovery uses a different family.
		if (isFindingDecision(modelAttempt.role)) {
			const ids = decisionModels[modelAttempt.role] ?? []
			decisionModels[modelAttempt.role] = ids
			const modelId = modelAttempt.modelId ?? modelAttempt.alias
			if (!ids.includes(modelId)) {
				ids.push(modelId)
			}
			// Verify both the requested deployment and its actual response.
			return (
				requested !== decisionAlias ||
				(modelAttempt.status === "succeeded" && !canDecideFinding(inspectionKind, modelAttempt.modelId))
			)
		}
		if (!inspectionModelAliases.includes(requested)) {
			return true
		}
		// Leave the independent finding title route in place.
		if (!modelFamily || modelAttempt.status !== "succeeded" || requested === modelAliases.inspectionFindingTitles) {
			return false
		}
		// Verify the actual serving model after checking its alias.
		return !modelAttempt.modelId?.toLowerCase().includes(modelFamily)
	})
	return {
		decisionModels,
		modelIds: [...new Set(attempts.map((attempt) => attempt.modelId ?? attempt.alias))],
		otherModelCallCount: unexpectedAttempts.length,
	}
}
