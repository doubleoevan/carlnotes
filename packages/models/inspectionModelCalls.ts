import { randomUUID } from "node:crypto"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type {
	InspectionCallRole,
	InspectionModelAttempt,
	InspectionToolMeasurement,
} from "@carlnotes/contracts/inspectionModelCalls"
import { isFindingPassRole } from "@carlnotes/contracts/inspectionModelCalls"
import { type InspectionRole, toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import { InspectionOpusFallbackRequired } from "@carlnotes/db/inspectionDispatchLimits"
import { inspectionGrant, loadInspectionExecution } from "@carlnotes/db/inspectionExecution"
import { saveInspectionAttempt, saveInspectionTools } from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError } from "@carlnotes/server/inspectionProviderProbe"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { currentInspectionModel, type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"
import { inspectionOpusFallbackAlias } from "./inspectionModelAliases"
import { applyInspectionReceipt, toInspectionModelId } from "./inspectionModelCallUsage"
import { releaseLateScript, reserveLateScript } from "./inspectionModelResults"
import {
	recordInspectionFallbackModel,
	reserveVerificationCost,
	retryAlternateInspectionRoute,
	toReroutedInspectionRequest,
} from "./inspectionModelRouting"
import { classifyOpusRejection, createOpusRecovery, InspectionOpusRejection } from "./inspectionOpusRecovery"
import {
	handleInspectionDispatchFailure,
	type InspectionRequestSender,
	isAmbiguousGatewayResponse,
	pauseForOpusAccess,
	prepareInspectionDispatch,
} from "./inspectionProviderRequest"
import { readLiteLLMModelPrices } from "./litellmProxy"
import { checkInspectionDispatchDeadline, retryInspectionModelCall } from "./modelCallRetry"

export { currentInspectionModel, type InspectionCallContext } from "./inspectionCallContext"
export { withInspectionResult, withInspectionScriptDraft } from "./inspectionModelResults"
/**
 * Bind consecutive calls to their activity without sharing state across concurrent inspections. A fixture supplies
 * its own recorder and, with no database row, the kind and model its calls run as.
 */
export async function withInspectionCalls<T>(
	inspectionId: string,
	role: InspectionCallRole,
	run: () => Promise<T>,
	save = saveInspectionAttempt,
	inspectionFixture?: {
		inspectionKind: InspectionKind
		inspectionModel: InspectionModel
		fixtureAnalyzer?: InspectionModel
	},
): Promise<T> {
	// Fixtures supply their own recorder and have no database row.
	const execution = save === saveInspectionAttempt ? await loadInspectionExecution(inspectionId) : null
	const inspectionKind = execution?.inspectionKind ?? inspectionFixture?.inspectionKind

	// the Inspection's model, the fixture's, or else the environment's default for the kind
	const inspectionModel =
		execution?.inspectionModel ??
		inspectionFixture?.inspectionModel ??
		(inspectionKind === "security"
			? "anthropicStandard"
			: toDefaultInspectionModel(inspectionKind, defaultInspectionModel()))
	// Bind the billed provider before any nested call.
	const customerProvider = execution?.grant?.credential.provider
	return inspectionCallContext.run(
		{
			inspectionId,
			role,
			save,
			inspectionModel,
			inspectionKind,
			customerProvider,
			fixtureAnalyzer: save !== saveInspectionAttempt ? inspectionFixture?.fixtureAnalyzer : undefined,
			scriptReservationOwnerId: execution?.scriptReservationOwnerId,
			inspectionPayer: customerProvider ? "customer" : "platform",
		},
		run,
	)
}

/**
 * Returns the kind of the bound activity's Inspection, if an Inspection or a fixture bound it.
 */
export function currentInspectionKind(): InspectionKind | undefined {
	return inspectionCallContext.getStore()?.inspectionKind
}

/** Only Claude routes request explicit caching and compaction. */
export function isUsingAnthropicInspectionOptions(): boolean {
	// A customer connection overrides the Topic's platform choice.
	const customerProvider = inspectionCallContext.getStore()?.customerProvider
	if (customerProvider) {
		return customerProvider === "anthropic"
	}
	// Apply Claude prompt caching to the two isolated readers too.
	const inspectionModel = currentInspectionModel()
	return (
		inspectionModel === "anthropicPremium" ||
		inspectionModel === "anthropicStandard" ||
		inspectionModel === "sonnet5_6" ||
		inspectionModel === "haiku5_5"
	)
}

/**
 * Groups concurrent model calls under one optional verification allowance.
 */
export function withInspectionBatch<T>(runBatch: () => Promise<T>, remainingDollars?: number): Promise<T> {
	const parentCall = inspectionCallContext.getStore()
	const verificationBudget = remainingDollars === undefined ? undefined : { remainingDollars }
	return parentCall
		? inspectionCallContext.run({ ...parentCall, parallelGroup: randomUUID(), verificationBudget }, runBatch)
		: runBatch()
}

/** A nested step owns its response and tool measurements, even when several steps run in parallel. */
export function withInspectionStep<T>(
	role: InspectionCallRole,
	run: () => Promise<T>,
	step?: number,
	subject?: string,
): Promise<T> {
	const parent = inspectionCallContext.getStore()
	return parent ? inspectionCallContext.run({ ...parent, role, step, subject, completed: undefined }, run) : run()
}

/** Add fenced UTF-8 result sizes after the model turn has returned and the tools have run. */
export async function recordInspectionTools(tools: InspectionToolMeasurement[]): Promise<void> {
	const scope = inspectionCallContext.getStore()
	if (scope?.completed && tools.length) {
		// include the tool measurements with the atomic step.
		if (pendingStepReceipt()) {
			scope.completed.tools = tools
			return
		}
		const saveTools = scope.save === saveInspectionAttempt ? saveInspectionTools : scope.save
		await saveTools({ ...scope.completed, tools })
	}
}

export async function inspectionCallPrices(aiModelAlias: string): Promise<InspectionModelAttempt["rates"]> {
	// A platform call reads LiteLLM's prices for its alias.
	const scope = inspectionCallContext.getStore()
	if (scope?.inspectionPayer !== "customer") {
		return readLiteLLMModelPrices(aiModelAlias)
	}

	// A customer call is priced at its grant's rates.
	const grant = await inspectionGrant(scope.inspectionId)
	if (!grant) {
		throw new Error("Inspection provider unavailable")
	}
	return grant.rates
}

/**
 * Returns a podcast script's charge, which is zero on a customer model key. The owner's spend rows already include it.
 */
export function inspectionScriptCharge(dollars: number): number {
	return inspectionCallContext.getStore()?.inspectionPayer === "customer" ? 0 : dollars
}

/** Create one logical call per SDK client. Each retry gets an independent dispatch row. */
export function inspectionFetch(
	aiModelAlias: string,
	effort: InspectionModelAttempt["effort"],
	send: InspectionRequestSender,
	modelRole: InspectionRole,
	fallbackAiModelAlias?: string,
	useLegacyScriptFallback = false,
): InspectionRequestSender {
	const callId = randomUUID()
	let dispatchAttemptNumber = 0
	const sendAttempt = async (
		deadlineMs: number,
		input: RequestInfo | URL,
		init?: RequestInit,
		alternateAiModelAlias: string = aiModelAlias,
		opusFallback?: InspectionModelAttempt["opusFallback"],
	): Promise<Response> => {
		const scope = inspectionCallContext.getStore()
		if (!scope) {
			return send(input, init)
		}

		const dispatch = await prepareInspectionDispatch({
			callContext: scope,
			modelRole,
			alternate: alternateAiModelAlias !== aiModelAlias,
			platformDispatch: { aiModelAlias: alternateAiModelAlias, effort, send, fallbackAiModelAlias, opusFallback },
			requestInput: input,
			requestOptions: init,
		})
		const modelAttempt = toAttempt(scope, dispatch, ++dispatchAttemptNumber, callId)

		// Wait for earlier verification holds before deciding whether the request fits.
		const settleVerificationCost = await reserveVerificationCost(scope.verificationBudget, dispatch.pendingCents)
		// Keep unknown dispatches reserved through the end of the batch.
		await scope.save({ ...modelAttempt }, dispatch.pendingCents).catch((error) => {
			// return the unused hold if another activity already proved this route unusable
			if (error instanceof InspectionOpusFallbackRequired) {
				settleVerificationCost(0)
			} else {
				settleVerificationCost(null)
			}
			throw error
		})
		// separate failed admission from a possible provider charge
		let hasDispatched = false
		try {
			await reserveLateScript(scope, modelAttempt.id, dispatch.pendingCents)
			// A slow reservation can outlive the activity or the model retry window.
			checkInspectionDispatchDeadline(deadlineMs, init?.signal)
			// Send, then apply the response to the attempt.
			hasDispatched = true
			const response = await dispatch.send(input, init)
			await applyInspectionReceipt(modelAttempt, response, dispatch.fallbackAiModelAlias)
			return await acceptInspectionResponse({ scope, modelAttempt, response, aiModelAlias, alternateAiModelAlias })
		} catch (error) {
			// Release a reservation that never reached the provider.
			if (!hasDispatched) {
				modelAttempt.status = "failed"
				modelAttempt.costDollars = 0
				throw error
			}
			return await handleRejectedDispatch(modelAttempt, error)
		} finally {
			// Return the unused reservation only for a known charge.
			settleVerificationCost(modelAttempt.costDollars)
			modelAttempt.durationMs = Date.now() - modelAttempt.startedAt
			// Tell a response that the provider lost from one that a stopped worker no longer waited for.
			const isFindingRequest = isFindingPassRole(modelAttempt.role) || modelAttempt.role === "architecture"
			if (isFindingRequest && modelAttempt.status === "pending" && !isActivityAttemptOver()) {
				modelAttempt.isResponseLost = true
			}
			await saveDispatchReceipt(scope, modelAttempt)
		}
	}
	// Give every physical dispatch a fresh attempt on this logical call.
	return async (input, init) => {
		// buffer a one-shot request stream before pricing or sending any physical attempt
		const requestOptions =
			init?.body instanceof ReadableStream ? { ...init, body: await new Response(init.body).arrayBuffer() } : init
		// keep a single recovery budget across HTTP retries for this logical request
		const scope = inspectionCallContext.getStore()
		if (scope) {
			scope.completed = undefined
			scope.rejectedAttemptCostDollars = 0
		}
		// preserve the original deadline and signal on recovered calls
		const attempt = (alternateAiModelAlias?: string): Promise<Response> =>
			retryInspectionModelCall(
				createOpusRecovery(
					async (deadlineMs, opusFallbackReason) => {
						const attemptAiModelAlias = opusFallbackReason ? inspectionOpusFallbackAlias(effort) : alternateAiModelAlias
						const attemptInput = input instanceof Request && requestOptions?.body == null ? input.clone() : input
						// update the price when the platform switches models
						const initForRoute =
							attemptAiModelAlias && scope?.inspectionPayer === "platform"
								? await toReroutedInspectionRequest(attemptAiModelAlias, attemptInput, requestOptions)
								: requestOptions
						return sendAttempt(deadlineMs, attemptInput, initForRoute, attemptAiModelAlias, opusFallbackReason)
					},
					(rejectedCostDollars) => {
						if (scope) {
							scope.rejectedAttemptCostDollars = (scope.rejectedAttemptCostDollars ?? 0) + rejectedCostDollars
						}
					},
				),
				init?.signal ?? (input instanceof Request ? input.signal : undefined),
			)
		return attempt().catch((error) =>
			retryAlternateInspectionRoute(
				error,
				modelRole,
				aiModelAlias,
				attempt,
				useLegacyScriptFallback ? { fallbackAiModelAlias } : undefined,
			),
		)
	}
}

async function handleRejectedDispatch(modelAttempt: InspectionModelAttempt, error: unknown): Promise<Response> {
	// keep recognized output stops out of transport retries and provider pauses
	const rejection = error instanceof InspectionOpusRejection ? error : classifyOpusRejection(modelAttempt, error)
	if (rejection) {
		throw rejection
	}
	// Release known rejections even when the last customer deployment cannot fulfill the request.
	if (error instanceof InspectionProviderError && modelAttempt.payer === "customer") {
		const retentionDenied = error.rejection === "data_retention"
		if (retentionDenied || error.status === 400 || error.status === 422) {
			modelAttempt.status = "failed"
			modelAttempt.costDollars = 0
			// Wait for access on the same key after a second retention denial.
			return retentionDenied
				? pauseForOpusAccess(modelAttempt.inspectionId)
				: incompleteInspectionResponse(error.status)
		}
	}
	return await handleInspectionDispatchFailure(modelAttempt, error)
}

// check whether the activity attempt was cancelled or has run out of time
function isActivityAttemptOver(): boolean {
	const activityAttempt = inspectionAttempt.getStore()
	return !!activityAttempt && (!!activityAttempt.signal?.aborted || Date.now() >= activityAttempt.deadline)
}

// defer only the accepted response to its result or step transaction
async function saveDispatchReceipt(scope: InspectionCallContext, modelAttempt: InspectionModelAttempt): Promise<void> {
	// leave the receipt of a response for the step or result transaction. a lost response never reaches one
	const isReceiptSavedWithResult =
		pendingStepReceipt() === modelAttempt || (!!scope.resultKey && scope.completed === modelAttempt)
	if (modelAttempt.isResponseLost || !isReceiptSavedWithResult) {
		// Keep an exhausted database retry out of the provider retry loop.
		await scope.save({ ...modelAttempt }).catch(() => {
			throw new Error("Inspection receipt write unconfirmed")
		})
		await releaseLateScript(scope, modelAttempt)
	}
}

function incompleteInspectionResponse(status = 400): Response {
	return Response.json({ error: { message: "Inspection output incomplete" } }, { status })
}

// accept one usable answer and leave rejected attempts for immediate settlement
async function acceptInspectionResponse({
	scope,
	modelAttempt,
	response,
	aiModelAlias,
	alternateAiModelAlias,
}: {
	scope: InspectionCallContext
	modelAttempt: InspectionModelAttempt
	response: Response
	aiModelAlias: string
	alternateAiModelAlias: string
}): Promise<Response> {
	// release definite rejections and charge billable stops before retrying
	if (response.status === 400 && modelAttempt.stopReason === "schema_enforcement_failed") {
		modelAttempt.costDollars ??= 0
	}
	const opusRejection = classifyOpusRejection(modelAttempt)
	if (opusRejection) {
		await response.body?.cancel()
		throw opusRejection
	}
	// never expose incomplete JSON or tool calls to the consumer after recovery
	if (
		modelAttempt.stopReason === "schema_enforcement_failed" ||
		(modelAttempt.opusFallback && response.ok && modelAttempt.modelId !== "claude-opus-5-5")
	) {
		await response.body?.cancel()
		modelAttempt.status = modelAttempt.costDollars == null ? "pending" : "failed"
		return incompleteInspectionResponse()
	}
	// Bind a successful receipt to this call alone.
	if (response.ok) {
		recordInspectionFallbackModel(modelAttempt, aiModelAlias, alternateAiModelAlias)
		scope.completed = modelAttempt
	} else if (modelAttempt.costDollars || isAmbiguousGatewayResponse(response.status, modelAttempt.costDollars)) {
		// Keep a billable or unknown result out of the automatic HTTP retry path.
		await response.body?.cancel()
		throw new InspectionProviderError(response.status)
	} else {
		modelAttempt.costDollars ??= 0
	}
	return response
}

/** Exclude amounts already settled with a reusable result from the enclosing cursor or stage debit. */
export function unsettledInspectionDollars(dollars: number): number {
	const activityAttempt = inspectionAttempt.getStore()
	const settledDollars = Math.min(activityAttempt?.settledResultDollars ?? 0, dollars)
	if (activityAttempt?.settledResultDollars) {
		activityAttempt.settledResultDollars -= settledDollars
	}
	return dollars - settledDollars
}

/**
 * Adds billed rejections to the accepted response cost or its estimate when no receipt is available.
 */
export function completedInspectionCostDollars(estimateDollars: number): number {
	const scope = inspectionCallContext.getStore()
	return (scope?.completed?.costDollars ?? estimateDollars) + (scope?.rejectedAttemptCostDollars ?? 0)
}

/** Returns the current successful turn for atomic settlement with the finding pass. */
export function pendingStepReceipt(): InspectionModelAttempt | undefined {
	const inspectionCall = inspectionCallContext.getStore()
	// defer settlement only for durable finder calls.
	if (
		inspectionAttempt.getStore()?.durable &&
		inspectionCall &&
		isFindingPassRole(inspectionCall.role) &&
		inspectionCall.step !== undefined &&
		inspectionCall.save === saveInspectionAttempt
	) {
		// return the receipt associated with this exact turn.
		return inspectionCall.completed
	}
	return undefined
}

function toAttempt(
	inspectionCall: InspectionCallContext,
	dispatch: Awaited<ReturnType<typeof prepareInspectionDispatch>>,
	dispatchAttemptNumber: number,
	callId: string,
): InspectionModelAttempt {
	const modelId = toInspectionModelId(dispatch.modelId)
	return {
		id: randomUUID(),
		...(inspectionCall.parallelGroup ? { parallelGroup: inspectionCall.parallelGroup } : {}),
		logicalCallId:
			inspectionCall.resultKey ??
			(isFindingPassRole(inspectionCall.role) && inspectionCall.step != null
				? `${inspectionCall.inspectionId}:finder:${inspectionCall.step}`
				: callId),
		inspectionId: inspectionCall.inspectionId,
		attempt: dispatchAttemptNumber,
		role: inspectionCall.role,
		step: inspectionCall.step ?? null,
		subject: inspectionCall.subject ?? null,
		alias: dispatch.aiModelAlias,
		...(modelId && { modelId, modelSource: "configured" }),
		...(dispatch.opusFallback && { opusFallback: dispatch.opusFallback }),
		effort: dispatch.effort,
		payer: inspectionCall.inspectionPayer,
		startedAt: Date.now(),
		durationMs: null,
		status: "pending",
		receipt: null,
		requestedLifetime: isFindingPassRole(inspectionCall.role) && isUsingAnthropicInspectionOptions() ? "5m" : null,
		effectiveLifetime: null,
		rates: dispatch.rates,
		tokens: null,
		costDollars: null,
		tools: [],
	}
}
