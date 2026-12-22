// Keep finding judgments on the model authorized to overturn the kind's evidence.
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionCallRole } from "@carlnotes/contracts/inspectionModelCalls"
import { isSecurityInspectionModelId, toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import { inspectionCallContext } from "./inspectionCallContext"

// Recognize the same unavailable route through the provider wrapper and its cause.
export const DECISION_MODEL_UNAVAILABLE = "Inspection judgment model unavailable"

/**
 * Chooses the judgment model independently of the discovery tier.
 */
export function findingDecisionModel(kind: InspectionKind): InspectionModel {
	return toDefaultInspectionModel(kind, "anthropicPremium")
}

/**
 * Identifies a role that can overturn a verified finding.
 */
export function isFindingDecision(role: InspectionCallRole): boolean {
	return role === "guidance" || role === "recheck"
}

/**
 * Checks whether a model ID can decide findings for this Inspection kind.
 */
export function canDecideFinding(kind: InspectionKind, modelId: string | undefined): boolean {
	if (!modelId) {
		return false
	}
	return kind === "security" ? isSecurityInspectionModelId(modelId) : /(?:^|[./:])claude-fable-\d/i.test(modelId)
}

/**
 * Binds pricing, reuse and dispatch to the judgment model while preserving the original payer.
 */
export function withFindingDecision<T>(
	kind: InspectionKind,
	role: "guidance" | "recheck",
	run: () => Promise<T>,
): Promise<T> {
	const parent = inspectionCallContext.getStore()
	if (!parent) {
		return run()
	}
	// A customer's adapter keeps the verified provider and key. Its model is checked before dispatch.
	return inspectionCallContext.run(
		{
			...parent,
			inspectionKind: kind,
			role,
			step: undefined,
			subject: undefined,
			inspectionModel: findingDecisionModel(kind),
			completed: undefined,
		},
		run,
	)
}

/**
 * Flags a serving model that cannot certify a fix or remove a locally verified finding.
 */
export function isUnexpectedDecisionModel(): boolean {
	const scope = inspectionCallContext.getStore()
	// Empty scopes represent offline stubs without a physical receipt.
	return !!(
		scope?.inspectionKind &&
		isFindingDecision(scope.role) &&
		scope.completed &&
		!canDecideFinding(scope.inspectionKind, scope.completed.modelId)
	)
}
