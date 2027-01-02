import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { canDecideFinding, findingDecisionModel, isFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { inspectionOpusFallbackAlias, toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { currentInspectionModel } from "@carlnotes/models/inspectionModelCalls"

const expectedModelIds: Partial<Record<InspectionModel, string>> = {
	openaiPremium: "gpt-6.2-astra",
	openaiStandard: "gpt-6.2-sol",
	sonnet5_6: "claude-sonnet-5-6",
	haiku5_5: "claude-haiku-5-5",
	gemini4Carbon: "gemini-4-carbon",
	grok4_7: "grok-4.7",
	grok4_6: "grok-4.6",
	glm5_3: "glm-5p3",
}

function hasConfirmedInspectionModel(inspectionModelAttempt: InspectionModelAttempt, expectedModelId: string): boolean {
	return (
		inspectionModelAttempt.status === "succeeded" &&
		inspectionModelAttempt.modelId === expectedModelId &&
		(inspectionModelAttempt.modelSource === "provider" || inspectionModelAttempt.modelSource === "proxyReceipt") &&
		!inspectionModelAttempt.stopReason
	)
}

// Credit a failure only after the same call succeeds on the same route and model.
function hasConfirmedModelCall(
	modelAttempt: InspectionModelAttempt,
	attempts: InspectionModelAttempt[],
	expectedModelId: string,
): boolean {
	if (modelAttempt.status !== "failed") {
		return hasConfirmedInspectionModel(modelAttempt, expectedModelId)
	}
	// Keep a mismatched deployment disqualifying even after a successful retry.
	if (modelAttempt.modelId && modelAttempt.modelId !== expectedModelId) {
		return false
	}
	// Match the logical call before accepting the later provider receipt.
	return attempts.some(
		(retryAttempt) =>
			retryAttempt.inspectionId === modelAttempt.inspectionId &&
			retryAttempt.logicalCallId === modelAttempt.logicalCallId &&
			retryAttempt.role === modelAttempt.role &&
			retryAttempt.subject === modelAttempt.subject &&
			retryAttempt.attempt > modelAttempt.attempt &&
			retryAttempt.alias === modelAttempt.alias &&
			hasConfirmedInspectionModel(retryAttempt, expectedModelId),
	)
}

/** Verify the failed attempts on this call before crediting a 5.5 recovery to its original route. */
export function requestedInspectionAlias(
	inspectionModelAttempt: InspectionModelAttempt,
	callAttempts: InspectionModelAttempt[],
): string {
	if (
		!inspectionModelAttempt.opusFallback ||
		inspectionModelAttempt.alias !== inspectionOpusFallbackAlias(inspectionModelAttempt.effort) ||
		inspectionOpusVersion(inspectionModelAttempt.modelId) !== "5-5"
	) {
		return inspectionModelAttempt.alias
	}
	// Match earlier 5.6 rejections for this logical call, role and subject.
	const priorRejections = callAttempts.filter(
		(priorAttempt) =>
			priorAttempt.inspectionId === inspectionModelAttempt.inspectionId &&
			priorAttempt.logicalCallId === inspectionModelAttempt.logicalCallId &&
			priorAttempt.role === inspectionModelAttempt.role &&
			priorAttempt.subject === inspectionModelAttempt.subject &&
			// match only earlier rejections of this logical request
			priorAttempt.attempt < inspectionModelAttempt.attempt &&
			priorAttempt.stopReason === inspectionModelAttempt.opusFallback &&
			priorAttempt.status === "failed" &&
			inspectionOpusVersion(priorAttempt.modelId) === "5-6",
	)
	// Require both primary attempts for a schema recovery and one for a refusal.
	const expectedRejectionCount = inspectionModelAttempt.opusFallback === "schema_enforcement_failed" ? 2 : 1
	const originalAiModelAlias = priorRejections[0]?.alias
	return originalAiModelAlias &&
		priorRejections.length === expectedRejectionCount &&
		priorRejections.every((rejectedAttempt) => rejectedAttempt.alias === originalAiModelAlias)
		? originalAiModelAlias
		: inspectionModelAttempt.alias
}

/**
 * Lists the serving models and counts calls outside the expected aliases or served by a different model. Without an
 * analyzer, the report expects the judgment model of an Inspection that the platform pays for.
 */
export function toInspectionModelCallReport({
	attempts,
	inspectionKind,
	inspectionModel = currentInspectionModel(inspectionKind),
	analyzer = findingDecisionModel(inspectionKind, { inspectionModel, inspectionPayer: "platform" }),
}: {
	attempts: InspectionModelAttempt[]
	inspectionKind: InspectionKind
	inspectionModel?: InspectionModel
	analyzer?: InspectionModel
}): { modelIds: string[]; otherModelCallCount: number; decisionModels: Record<string, string[]> } {
	const aliasesByRole = toInspectionModelAliases(inspectionKind, inspectionModel)
	const inspectionModelAliases = Object.values(aliasesByRole)
	const expectedModelFamily =
		inspectionModel === "anthropicPremium" ? "fable" : inspectionModel === "anthropicStandard" ? "opus" : undefined
	// Check the model returned by the provider, including package ranking and verification.
	const decisionModelAlias = toInspectionModelAliases(
		inspectionKind,
		inspectionKind === "security" ? "anthropicStandard" : analyzer,
	).inspection
	const decisionModels: Record<string, string[]> = {}
	const expectedModelId = expectedModelIds[inspectionModel]
	const titleAlias = inspectionKind === "security" ? undefined : aliasesByRole.inspectionFindingTitles
	const unexpectedAttempts = attempts.filter((modelAttempt) => {
		const requestedAiModelAlias = requestedInspectionAlias(modelAttempt, attempts)
		// Pin rejection-capable roles even when discovery uses a different family.
		if (isFindingDecision(modelAttempt.role)) {
			const decisionModelIds = decisionModels[modelAttempt.role] ?? []
			const decisionModelId = modelAttempt.modelId ?? modelAttempt.alias
			decisionModels[modelAttempt.role] = [...new Set([...decisionModelIds, decisionModelId])]
			// Verify both the requested deployment and its actual response.
			return (
				requestedAiModelAlias !== decisionModelAlias ||
				(modelAttempt.status === "succeeded" && !canDecideFinding(inspectionKind, modelAttempt.modelId, analyzer))
			)
		}
		if (!inspectionModelAliases.includes(requestedAiModelAlias)) {
			return true
		}
		// Keep the independent title deployment outside the reader identity check.
		if (requestedAiModelAlias === titleAlias) {
			return false
		}
		// confirm which model answered from the provider or proxy receipt
		if (expectedModelId) {
			return !hasConfirmedModelCall(modelAttempt, attempts, expectedModelId)
		}
		// Exclude failed attempts from the family check.
		if (!expectedModelFamily || modelAttempt.status !== "succeeded") {
			return false
		}
		// Verify the actual serving model after checking its alias.
		return !modelAttempt.modelId?.toLowerCase().includes(expectedModelFamily)
	})
	return {
		decisionModels,
		modelIds: [...new Set(attempts.map((modelAttempt) => modelAttempt.modelId ?? modelAttempt.alias))],
		otherModelCallCount: unexpectedAttempts.length,
	}
}
