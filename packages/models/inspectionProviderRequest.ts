import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	canSendLostRequestAgain,
	isFindingPassRole,
	repeatableInspectionCallRoles,
} from "@carlnotes/contracts/inspectionModelCalls"
import {
	type InspectionRole,
	inspectionEffort,
	inspectionOpusVersion,
	isCustomerInspectionModelAllowed,
	isSecurityInspectionModelId,
} from "@carlnotes/contracts/inspectionProviders"
import { customerInspectionGrant } from "@carlnotes/db/inspectionBillingPin"
import { inspectionGrant, pauseInspectionProvider } from "@carlnotes/db/inspectionExecution"
import { saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError, invokeInspectionAdapter } from "@carlnotes/server/inspectionProviderProbe"
import { countInspectionMetric, inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { canDecideFinding, DECISION_MODEL_UNAVAILABLE, isFindingDecision } from "./inspectionDecisionModel"
import type { InspectionCallContext } from "./inspectionModelCalls"
import { configuredModelId, readLiteLLMModelPrices, toCallTokenPrices } from "./litellmProxy"

export type InspectionRequestSender = (
	requestInput: RequestInfo | URL,
	requestOptions?: RequestInit,
) => Promise<Response>

type InspectionModelRequestOptions = {
	requestInput: RequestInfo | URL
	requestOptions?: RequestInit
	modelRates: InspectionModelAttempt["rates"]
	outputLimitField?: "max_tokens" | "max_completion_tokens"
}

/**
 * Prices the request with the same token limit that will reach the provider.
 */
export async function prepareInspectionModelRequest({
	requestInput,
	requestOptions,
	modelRates,
	outputLimitField = "max_completion_tokens",
}: InspectionModelRequestOptions): Promise<{
	body: Record<string, unknown>
	pendingCents: number
	normalizedBody?: string
}> {
	// Clone an SDK request before inspecting the body.
	const requestBody = requestOptions?.body ?? (requestInput instanceof Request ? requestInput.clone().body : undefined)
	const requestBodyText = await new Response(requestBody).text()

	// Parse the body and check its output limit.
	const requestFields = JSON.parse(requestBodyText) as Record<string, unknown>
	if (requestFields.max_tokens != null && requestFields.max_completion_tokens != null) {
		throw new Error("Conflicting inspection output limits")
	}
	const maxOutputTokens = requestFields.max_tokens ?? requestFields.max_completion_tokens ?? 32_768
	// Validate the output token limit before pricing the request.
	if (
		typeof maxOutputTokens !== "number" ||
		!Number.isSafeInteger(maxOutputTokens) ||
		maxOutputTokens <= 0 ||
		maxOutputTokens > 200000
	) {
		throw new Error("Invalid inspection output limit")
	}

	// Preserve the original request bytes for calls with an explicit limit.
	let normalizedBody: string | undefined
	if (requestFields.max_tokens == null && requestFields.max_completion_tokens == null) {
		delete requestFields.max_tokens
		delete requestFields.max_completion_tokens
		requestFields[outputLimitField] = maxOutputTokens
		normalizedBody = JSON.stringify(requestFields)
	}
	// A UTF-8 byte upper bound keeps concurrent requests within the owner's remaining hold, at the prices a prompt of
	// that bound pays.
	const promptTokenBound = Buffer.byteLength(normalizedBody ?? requestBodyText) + 4096
	const callPrices = toCallTokenPrices(modelRates, promptTokenBound)
	const maxInputCostDollars =
		promptTokenBound *
		Math.max(callPrices.inputCostPerToken, callPrices.cacheCreationInputTokenCost, callPrices.cacheReadInputTokenCost)
	return {
		body: requestFields,
		normalizedBody,
		pendingCents: Math.ceil(100 * (maxInputCostDollars + maxOutputTokens * callPrices.outputCostPerToken)),
	}
}

type InspectionDispatch = {
	aiModelAlias: string
	modelId?: string
	opusFallback?: InspectionModelAttempt["opusFallback"]
	rates: InspectionModelAttempt["rates"]
	effort: InspectionModelAttempt["effort"]
	send: InspectionRequestSender
	pendingCents?: number
	fallbackAiModelAlias?: string
}

type InspectionDispatchOptions = {
	alternate?: boolean
	callContext: InspectionCallContext
	modelRole: InspectionRole
	platformDispatch: Omit<InspectionDispatch, "rates">
	requestInput: RequestInfo | URL
	requestOptions?: RequestInit
}

/**
 * Resolves the provider, spending hold and sender for a single model dispatch.
 */
export async function prepareInspectionDispatch(
	dispatchOptions: InspectionDispatchOptions,
): Promise<InspectionDispatch> {
	const { callContext, modelRole, requestInput, requestOptions } = dispatchOptions
	if (callContext.inspectionPayer === "platform") {
		return preparePlatformInspectionDispatch(dispatchOptions)
	}

	// Use the owner’s provider grant for customer calls.
	const pinnedGrant = await inspectionGrant(callContext.inspectionId)
	// replay a retention decision across calls and activities without changing the account's selection
	const opusFallback = pinnedGrant?.requiresOpus55 ? "data_retention" : dispatchOptions.platformDispatch.opusFallback
	const providerGrant =
		(dispatchOptions.alternate || opusFallback) && pinnedGrant
			? await loadAlternateInspectionGrant(pinnedGrant, callContext, !!opusFallback)
			: pinnedGrant
	// pause the Inspection if this account lacks an eligible 5.5 deployment
	if (opusFallback && (!providerGrant || inspectionOpusVersion(providerGrant.modelId) !== "5-5")) {
		return pauseForOpusAccess(callContext.inspectionId)
	}
	if (!providerGrant) {
		throw new Error("Inspection provider unavailable")
	}

	// Never fall through to a different provider when a customer lacks the judgment model.
	if (callContext.role !== "analysis" || callContext.inspectionKind === "security") {
		assertDecisionRoute(callContext, providerGrant.modelId)
	}
	// Reject a provider model outside the allowed set.
	if (
		callContext.inspectionKind &&
		!isCustomerInspectionModelAllowed(
			callContext.inspectionKind,
			providerGrant.credential.provider,
			providerGrant.modelId,
		)
	) {
		throw new Error("Security inspections refuse a customer model other than Claude Opus")
	}

	// Apply the configured effort and hold the estimated request cost.
	const { body, pendingCents } = await prepareInspectionModelRequest({
		requestInput,
		requestOptions,
		modelRates: providerGrant.rates,
	})
	const effort = inspectionEffort(modelRole, providerGrant.efforts)
	return {
		aiModelAlias: `customer-${providerGrant.credential.provider}`,
		modelId: providerGrant.modelId,
		opusFallback,
		rates: providerGrant.rates,
		effort,
		pendingCents,
		send: () =>
			invokeInspectionAdapter(
				{
					ownerId: providerGrant.ownerId,
					inspectionId: callContext.inspectionId,
					credential: providerGrant.credential,
					version: providerGrant.version,
					role: modelRole,
					effort,
					modelId: providerGrant.modelId,
					body,
				},
				requestOptions?.signal,
			),
	}
}

// Keep the connected key when neither Opus deployment accepts this Inspection.
export async function pauseForOpusAccess(inspectionId: string): Promise<never> {
	await pauseInspectionProvider(inspectionId, "entitlement", { isConnectionKept: true })
	throw new Error("Inspection provider paused")
}

// Require the same account, provider and credential revision on a verified alternate.
async function loadAlternateInspectionGrant(
	pinned: NonNullable<Awaited<ReturnType<typeof inspectionGrant>>>,
	scope: InspectionCallContext,
	requiresOpus55: boolean,
): Promise<typeof pinned | null> {
	const alternateGrant = await customerInspectionGrant(pinned.ownerId, undefined, scope.inspectionKind, {
		excludedAiModelId: pinned.modelId,
		requiresOpus55,
	})
	return alternateGrant?.ownerId === pinned.ownerId &&
		alternateGrant.credential.provider === pinned.credential.provider &&
		alternateGrant.version === pinned.version
		? alternateGrant
		: null
}

function assertDecisionRoute(scope: InspectionCallContext, modelId: string | undefined): void {
	if (
		scope.role === "fileRead" &&
		(scope.includesSecurity || scope.inspectionKind === "security") &&
		!inspectionOpusVersion(modelId)
	) {
		throw Error("File discovery requires the bound Opus deployment")
	}
	// Enforce the analyzer independently of the reader.
	if (scope.inspectionKind && isFindingDecision(scope.role) && !canDecideFinding(scope.inspectionKind, modelId)) {
		throw new Error(DECISION_MODEL_UNAVAILABLE)
	}
}

async function preparePlatformInspectionDispatch({
	callContext,
	modelRole,
	platformDispatch,
	requestInput,
	requestOptions,
}: InspectionDispatchOptions): Promise<InspectionDispatch> {
	// Check the serving model before pricing a Security dispatch.
	const aliasModelPrices = await readLiteLLMModelPrices(platformDispatch.aiModelAlias)
	const modelId = configuredModelId(aliasModelPrices)
	assertDecisionRoute(callContext, modelId)
	// require a verified 5.5 target before replaying a request
	if (platformDispatch.opusFallback && inspectionOpusVersion(modelId) !== "5-5") {
		throw new Error("Inspection Opus 5.5 route unavailable")
	}
	if (callContext.inspectionKind === "security" && !(modelId && isSecurityInspectionModelId(modelId))) {
		throw new Error(`Security inspections refuse ${platformDispatch.aiModelAlias}, which does not run Claude Opus`)
	}
	// Price late scripts once the original recording hold has expired.
	const requiresHold =
		!!callContext.scriptReservationOwnerId ||
		!!callContext.verificationBudget ||
		isFindingPassRole(callContext.role) ||
		callContext.save !== saveInspectionAttempt
	// Preserve the request body when no hold is needed.
	if (!requiresHold || (!requestOptions?.body && !(requestInput instanceof Request))) {
		return { ...platformDispatch, modelId, rates: aliasModelPrices }
	}
	const { pendingCents, normalizedBody } = await prepareInspectionModelRequest({
		requestInput,
		requestOptions,
		modelRates: aliasModelPrices,
		outputLimitField: modelRole === "script" ? "max_completion_tokens" : "max_tokens",
	})
	// Send a missing limit explicitly so the proxy cannot substitute a larger allowance.
	const send = normalizedBody ? withPricedInspectionBody(platformDispatch.send, normalizedBody) : platformDispatch.send
	return { ...platformDispatch, modelId, rates: aliasModelPrices, pendingCents, send }
}

function withPricedInspectionBody(
	sendRequest: InspectionRequestSender,
	normalizedBody: string,
): InspectionRequestSender {
	return (requestInput, requestOptions) => {
		// Let the transport compute the size of the updated body.
		const headers = new Headers(
			requestOptions?.headers ?? (requestInput instanceof Request ? requestInput.headers : undefined),
		)
		headers.delete("content-length")
		return sendRequest(requestInput, { ...requestOptions, headers, body: normalizedBody })
	}
}

/**
 * Identifies a gateway failure without a receipt that could hide a billed upstream call.
 */
export function isAmbiguousGatewayResponse(status: number | undefined, costDollars: number | null = null): boolean {
	return costDollars === null && (status === 500 || status === 502 || status === 504)
}

function isSafeDispatchRetry(error: unknown): boolean {
	return error instanceof InspectionProviderError
		? isTransientDependency(error, "model") && !isAmbiguousGatewayResponse(error.status)
		: /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test((error as { code?: string } | null)?.code ?? "")
}

/**
 * Marks a repeatable request whose response was lost while its worker still waited for it.
 */
export function markLostResponse(modelAttempt: InspectionModelAttempt): void {
	const isRepeatable = repeatableInspectionCallRoles.includes(modelAttempt.role)
	// Leave out a response that a stopped worker no longer waited for.
	if (isRepeatable && modelAttempt.status === "pending" && !isActivityAttemptOver()) {
		modelAttempt.isResponseLost = true
	}
}

// Check whether the activity attempt was cancelled or has run out of time.
function isActivityAttemptOver(): boolean {
	const activityAttempt = inspectionAttempt.getStore()
	return !!activityAttempt && (!!activityAttempt.signal?.aborted || Date.now() >= activityAttempt.deadline)
}

// Name a lost response that the pass may ask for again apart from every other unknown outcome.
function toUnknownOutcomeError(modelAttempt: InspectionModelAttempt): Error {
	markLostResponse(modelAttempt)
	if (!inspectionAttempt.getStore()?.durable || !canSendLostRequestAgain(modelAttempt)) {
		return new Error("Inspection outcome unconfirmed")
	}
	countInspectionMetric("lostResponses")
	return new Error("Inspection response lost")
}

/**
 * Releases a definite rejection, preserves an uncertain hold and propagates the failure without repeating paid work.
 */
export async function handleInspectionDispatchFailure(
	modelAttempt: InspectionModelAttempt,
	error: unknown,
): Promise<never> {
	// Network failures may be billed. Preserve unresolved cost until the receipt arrives.
	modelAttempt.status = "failed"
	if (modelAttempt.costDollars) {
		throw new Error("Inspection response billed without a result")
	}
	// Release the hold only after a definite rejection or a failed connection.
	if (
		error instanceof InspectionProviderError &&
		inspectionAttempt.getStore()?.durable &&
		[401, 402, 403, 404, 429].includes(error.status ?? 0)
	) {
		modelAttempt.costDollars = 0
		throw Object.assign(error, { freeRejection: true })
	}
	// Release definite network refusals before retrying.
	if (isSafeDispatchRetry(error)) {
		modelAttempt.costDollars = 0
		throw error
	}
	// A gateway timeout and a lost transport response can both hide paid upstream work.
	if (
		error instanceof InspectionProviderError ? isAmbiguousGatewayResponse(error.status) : inspectionAttempt.getStore()
	) {
		modelAttempt.status = "pending"
		throw toUnknownOutcomeError(modelAttempt)
	}
	// Apply permanent rejection handling to the payer that owns this call.
	if (modelAttempt.payer === "platform") {
		modelAttempt.costDollars = 0
	}
	if (modelAttempt.payer === "customer") {
		const reason = error instanceof InspectionProviderError ? error.reason : "unconfirmed"
		// Only an explicit rejection rules out a charge. Unknown outcomes keep the hold.
		if (reason !== "unconfirmed") {
			modelAttempt.costDollars = 0
		}
		await pauseInspectionProvider(modelAttempt.inspectionId, reason)
		throw new Error("Inspection provider paused")
	}
	throw error
}
