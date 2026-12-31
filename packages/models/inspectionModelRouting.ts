import { type InspectionKind, type InspectionModel, inspectionModels } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type InspectionRole,
	inspectionProviderPause,
	isPublicInspectionModelId,
} from "@carlnotes/contracts/inspectionProviders"
import { pauseInspectionProvider } from "@carlnotes/db/inspectionExecution"
import { countInspectionMetric } from "@carlnotes/server/inspectionRetry"
import { type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"
import { isFindingDecision } from "./inspectionDecisionModel"

// Recognize a check that its allowance can no longer pay for, through the provider wrapper and its cause.
export const VERIFICATION_ALLOWANCE_EXHAUSTED = "Inspection verification allowance exhausted"

/**
 * Holds the priced maximum for one verification call and returns its settlement function.
 */
export async function reserveVerificationCost(
	verificationBudget: InspectionCallContext["verificationBudget"],
	pendingCents?: number,
): Promise<(dollars: number | null) => void> {
	if (!verificationBudget) {
		return () => {}
	}
	// Require a known upper bound even when the provider explicitly prices the call at zero.
	if (pendingCents === undefined || !Number.isSafeInteger(pendingCents) || pendingCents < 0) {
		throw new Error("Missing inspection verification price")
	}
	const holdDollars = pendingCents / 100
	// A sibling's maximum charge can temporarily block a call whose actual cost fits.
	verificationBudget.holds ??= new Set<Promise<void>>()
	const holds = verificationBudget.holds
	while (holdDollars > verificationBudget.remainingDollars) {
		if (!holds.size) {
			throw new Error(VERIFICATION_ALLOWANCE_EXHAUSTED)
		}
		await Promise.race(holds)
	}
	// Reserve before dispatch. Wake waiters even when the provider charge is unknown.
	const hold = Promise.withResolvers<void>()
	holds.add(hold.promise)
	verificationBudget.remainingDollars -= holdDollars
	return (dollars) => {
		if (!holds.delete(hold.promise)) {
			return
		}
		// Keep an unconfirmed charge reserved through the end of this batch.
		if (dollars != null) {
			verificationBudget.remainingDollars += holdDollars - dollars
		}
		hold.resolve()
	}
}

/**
 * Records the alternate model family without exposing deployment names.
 */
export function recordInspectionFallbackModel(
	inspectionModelAttempt: InspectionModelAttempt,
	primaryAiModelAlias: string,
	servingAiModelAlias: string,
): void {
	if (
		primaryAiModelAlias === servingAiModelAlias &&
		(inspectionModelAttempt.payer === "customer" || inspectionModelAttempt.alias === primaryAiModelAlias)
	) {
		return
	}
	// Use the confirmed role when the serving ID is unavailable.
	const servingAiModelId = inspectionModelAttempt.modelId?.toLowerCase() ?? ""
	if (servingAiModelId.includes("opus") || servingAiModelAlias.startsWith("health-inspection-standard")) {
		countInspectionMetric("fallbackOpus")
	} else if (
		servingAiModelId.includes("fable") ||
		servingAiModelAlias.startsWith("health-inspection-performance") ||
		servingAiModelAlias.startsWith("health-inspection-quality")
	) {
		// Keep provider deployment names private.
		countInspectionMetric("fallbackFable")
	} else if (isPublicInspectionModelId(servingAiModelId)) {
		countInspectionMetric(`fallbackModel_${servingAiModelId}`)
	}
}

/**
 * Replaces the requested model before calculating the new dispatch hold.
 */
export async function toReroutedInspectionRequest(
	aiModelAlias: string,
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<RequestInit> {
	// read the original payload from the request or its options
	const rawRequestBody = init?.body ?? (input instanceof Request ? input.clone().body : null)
	const requestBody = (await new Response(rawRequestBody).json()) as Record<string, unknown>
	// let the client recalculate the length after the model changes
	const requestHeaders = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
	requestHeaders.delete("content-length")
	return { ...init, headers: requestHeaders, body: JSON.stringify({ ...requestBody, model: aiModelAlias }) }
}

/**
 * Tries an eligible route within the same provider after a confirmed free rejection.
 */
export async function retryAlternateInspectionRoute(
	error: unknown,
	inspectionRole: InspectionRole,
	primaryAiModelAlias: string,
	sendInspectionRequest: (aiModelAlias: string) => Promise<Response>,
	legacyScriptRoute?: { fallbackAiModelAlias?: string },
): Promise<Response> {
	const callContext = inspectionCallContext.getStore()
	if (!callContext?.inspectionKind || !(error as { freeRejection?: boolean })?.freeRejection) {
		throw error
	}
	// Persist a customer access failure even when the judgment cannot switch models.
	const isDecisionCall = isFindingDecision(callContext.role)
	if (callContext.inspectionPayer === "customer") {
		if (isDecisionCall) {
			return pauseRejectedProvider(callContext.inspectionId, error)
		}
		return retryCustomerModel(callContext.inspectionId, error, sendInspectionRequest)
	}
	// Keep the in-activity fallback for recordings whose history predates explicit route selection.
	if (isDecisionCall || (inspectionRole === "script" && !legacyScriptRoute?.fallbackAiModelAlias)) {
		throw error
	}
	// Retry a different deployment or tier within the chosen provider.
	const fallbackAiModelAlias =
		legacyScriptRoute?.fallbackAiModelAlias ??
		(await toFallbackAiModelAlias(callContext.inspectionKind, callContext.inspectionModel, inspectionRole))
	if (!fallbackAiModelAlias || fallbackAiModelAlias === primaryAiModelAlias) {
		throw error
	}
	return sendInspectionRequest(fallbackAiModelAlias)
}

// Try only a verified model on the original customer provider.
async function retryCustomerModel(
	inspectionId: string,
	error: unknown,
	sendInspectionRequest: (aiModelAlias: string) => Promise<Response>,
): Promise<Response> {
	try {
		return await sendInspectionRequest("customer-alternate")
	} catch (failure) {
		// Preserve pending receipts across pauses.
		if ((failure as { freeRejection?: boolean })?.freeRejection || String(failure).includes("provider unavailable")) {
			return pauseRejectedProvider(inspectionId, error)
		}
		throw failure
	}
}

// Keep the customer connection available for recovery on the same provider.
async function pauseRejectedProvider(inspectionId: string, error: unknown): Promise<never> {
	await pauseInspectionProvider(inspectionId, inspectionProviderPause((error as { status: number }).status), {
		isConnectionKept: true,
	})
	throw new Error("Inspection provider paused")
}

// retry only within the selected provider
const fallbackInspectionModels: Partial<Record<InspectionModel, InspectionModel>> = {
	anthropicStandard: "anthropicPremium",
	anthropicPremium: "anthropicStandard",
	openaiStandard: "openaiPremium",
	openaiPremium: "openaiStandard",
	grok4_7: "grok4_6",
	grok4_6: "grok4_7",
}

/** Returns a fallback only when both models are available from the same provider. */
export function toFallbackInspectionModel(
	inspectionModel: InspectionModel,
	releasedInspectionModels: readonly InspectionModel[] = inspectionModels,
): InspectionModel | undefined {
	const fallbackInspectionModel = fallbackInspectionModels[inspectionModel]
	return fallbackInspectionModel &&
		releasedInspectionModels.includes(inspectionModel) &&
		releasedInspectionModels.includes(fallbackInspectionModel)
		? fallbackInspectionModel
		: undefined
}

async function toFallbackAiModelAlias(
	inspectionKind: InspectionKind,
	inspectionModel: InspectionModel,
	inspectionRole: InspectionRole,
): Promise<string | undefined> {
	if (inspectionKind === "security") {
		return "health-inspection-standard-full"
	}
	const fallbackInspectionModel = toFallbackInspectionModel(inspectionModel)
	if (!fallbackInspectionModel) {
		return undefined
	}
	// keep the requested role when switching models
	const { toInspectionModelAliases } = await import("./inspectionModelAliases")
	const fallbackAliases = toInspectionModelAliases(inspectionKind, fallbackInspectionModel)
	if (inspectionRole === "script") {
		return fallbackAliases.fullRead
	}
	return fallbackAliases[inspectionRole === "findingTitles" ? "inspectionFindingTitles" : inspectionRole]
}
