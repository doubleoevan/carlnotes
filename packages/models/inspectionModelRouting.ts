import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { type InspectionRole, inspectionProviderPause } from "@carlnotes/contracts/inspectionProviders"
import { pauseInspectionProvider } from "@carlnotes/db/inspectionExecution"
import { countInspectionMetric } from "@carlnotes/server/inspectionRetry"
import { type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"
import { isFindingDecision } from "./inspectionDecisionModel"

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
			throw new Error("Inspection verification allowance exhausted")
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
	attempt: InspectionModelAttempt,
	primaryAiModelAlias: string,
	servingAiModelAlias: string,
): void {
	if (
		primaryAiModelAlias === servingAiModelAlias &&
		(attempt.payer === "customer" || attempt.alias === primaryAiModelAlias)
	) {
		return
	}
	// Use the confirmed role when the serving ID is unavailable.
	const servingModelId = attempt.modelId?.toLowerCase() ?? ""
	if (servingModelId.includes("opus") || servingAiModelAlias.startsWith("health-inspection-standard")) {
		countInspectionMetric("fallbackOpus")
	} else if (
		servingModelId.includes("fable") ||
		servingAiModelAlias.startsWith("health-inspection-performance") ||
		servingAiModelAlias.startsWith("health-inspection-quality")
	) {
		// Keep provider deployment names private.
		countInspectionMetric("fallbackFable")
	} else if (/^(gpt-|o[1-9]|claude-)[a-z0-9_.-]{1,64}$/.test(servingModelId)) {
		countInspectionMetric(`fallbackModel_${servingModelId}`)
	}
}

/**
 * Replaces the requested model before calculating the new dispatch hold.
 */
export async function toReroutedInspectionRequest(
	alias: string,
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<RequestInit> {
	const body = init?.body ?? (input instanceof Request ? input.clone().body : null)
	const requestBody = (await new Response(body).json()) as Record<string, unknown>
	const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
	headers.delete("content-length")
	return { ...init, headers, body: JSON.stringify({ ...requestBody, model: alias }) }
}

/**
 * Tries an eligible route within the same provider after a confirmed free rejection.
 */
export async function retryAlternateInspectionRoute(
	error: unknown,
	role: InspectionRole,
	primaryAiModelAlias: string,
	attempt: (alias: string) => Promise<Response>,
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
		return retryCustomerModel(callContext.inspectionId, error, attempt)
	}
	// Keep the in-activity fallback for recordings whose history predates explicit route selection.
	if (isDecisionCall || (role === "script" && !legacyScriptRoute)) {
		throw error
	}
	// Retry a different deployment or tier within the chosen provider.
	const alternateAiModelAlias =
		legacyScriptRoute?.fallbackAiModelAlias ??
		(await alternateRoute(callContext.inspectionKind, callContext.inspectionModel, role))
	if (alternateAiModelAlias === primaryAiModelAlias) {
		throw error
	}
	return attempt(alternateAiModelAlias)
}

// Try only a verified model on the original customer provider.
async function retryCustomerModel(
	inspectionId: string,
	error: unknown,
	attempt: (alias: string) => Promise<Response>,
): Promise<Response> {
	try {
		return await attempt("customer-alternate")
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

// Keep tier changes within the original provider.
export const alternateModels: Record<InspectionModel, InspectionModel> = {
	anthropicStandard: "anthropicPremium",
	anthropicPremium: "anthropicStandard",
	openaiStandard: "openaiPremium",
	openaiPremium: "openaiStandard",
}

async function alternateRoute(
	inspectionKind: InspectionKind,
	inspectionModel: InspectionModel,
	role: InspectionRole,
): Promise<string> {
	if (inspectionKind === "security") {
		return "health-inspection-standard-full"
	}
	const { toInspectionModelAliases } = await import("./inspectionModelAliases")
	const modelAliases = toInspectionModelAliases(inspectionKind, alternateModels[inspectionModel])
	return modelAliases[role === "script" ? "fullRead" : role === "findingTitles" ? "inspection" : role]
}
