// Keep finding judgments on the model authorized to overturn the kind's evidence.
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionCallRole } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionOpusVersion } from "@carlnotes/contracts/inspectionProviders"
import { canShareInspectionReads } from "@carlnotes/server/inspectionSettings"
import { type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"

// Recognize the same unavailable route through the provider wrapper and its cause.
export const DECISION_MODEL_UNAVAILABLE = "Inspection judgment model unavailable"

/**
 * Chooses the judgment model independently of the discovery tier. The reader's model and payer come from the current
 * call, or from a scope that the caller passes.
 */
export function findingDecisionModel(
	kind: InspectionKind,
	scope:
		| Pick<InspectionCallContext, "inspectionModel" | "inspectionPayer" | "fixtureAnalyzer">
		| undefined = inspectionCallContext.getStore(),
): InspectionModel {
	if (kind === "security") {
		return "anthropicStandard"
	}
	if (scope?.fixtureAnalyzer) {
		return scope.fixtureAnalyzer
	}
	// Keep the ordinary judgment model whenever the reader lacks a passing shared-read result.
	return scope && canShareInspectionReads(scope.inspectionModel, scope.inspectionPayer)
		? scope.inspectionModel
		: "anthropicPremium"
}

/**
 * Identifies a role that can overturn a verified finding.
 */
export function isFindingDecision(role: InspectionCallRole): boolean {
	return role === "analysis" || role === "guidance" || role === "recheck"
}

/**
 * Checks whether a model ID can decide findings for this Inspection kind.
 */
export function canDecideFinding(
	kind: InspectionKind,
	modelId: string | undefined,
	requestedAnalyzer?: InspectionModel,
): boolean {
	if (!modelId) {
		return false
	}
	if (kind === "security") {
		return !!inspectionOpusVersion(modelId)
	}
	// Match a deployment version, including provider-prefixed receipts.
	const model = requestedAnalyzer ?? findingDecisionModel(kind)
	if (model === "anthropicStandard") {
		return !!inspectionOpusVersion(modelId)
	}
	// Permit the fixture-only analyzer only inside an explicitly bound synthetic call.
	if (model === "sonnet5_6" && inspectionCallContext.getStore()?.fixtureAnalyzer === "sonnet5_6") {
		return modelId.split("/").at(-1) === "claude-sonnet-5-6"
	}
	const expected = {
		anthropicStandard: "claude-opus-5-6",
		anthropicPremium: "claude-fable-5-2",
		openaiPremium: "gpt-6.2-astra",
		openaiStandard: "gpt-6.2-sol",
	}[model as import("@carlnotes/contracts/enums").ReleasedInspectionModel]
	const id = modelId.split("/").at(-1)
	return !!expected && id === expected
}

/**
 * Binds pricing, reuse and dispatch to the judgment model while preserving the original payer.
 */
export function withFindingDecision<T>(
	kind: InspectionKind,
	role: "guidance" | "recheck" | "analysis",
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
			inspectionModel:
				role === "analysis" && parent.inspectionPayer === "customer"
					? parent.inspectionModel
					: findingDecisionModel(kind),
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
	// Allow the verified customer's own reader only for ordinary analysis.
	if (scope?.role === "analysis" && scope.inspectionPayer === "customer" && scope.inspectionKind !== "security") {
		return false
	}
	// Keep a different Opus release from settling a shared judgment. Send the lead to the ordinary tools.
	if (scope?.role === "analysis" && scope.completed && scope.inspectionModel === "anthropicStandard") {
		return inspectionOpusVersion(scope.completed.modelId) !== "5-6"
	}
	// Empty scopes represent offline stubs without a physical receipt.
	return !!(
		scope?.inspectionKind &&
		isFindingDecision(scope.role) &&
		scope.completed &&
		!canDecideFinding(scope.inspectionKind, scope.completed.modelId)
	)
}
