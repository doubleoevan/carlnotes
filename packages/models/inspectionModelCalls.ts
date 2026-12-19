import { randomUUID } from "node:crypto"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type {
	InspectionCallRole,
	InspectionModelAttempt,
	InspectionToolMeasurement,
} from "@carlnotes/contracts/inspectionModelCalls"
import { type InspectionRole, toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import { inspectionGrant, loadInspectionExecution } from "@carlnotes/db/inspectionExecution"
import { saveInspectionAttempt, saveInspectionTools } from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError } from "@carlnotes/server/inspectionProviderProbe"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { currentInspectionModel, type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"
import { applyInspectionReceipt } from "./inspectionModelCallUsage"
import { releaseLateScript, reserveLateScript } from "./inspectionModelResults"
import {
	recordInspectionFallbackModel,
	reserveVerificationCost,
	retryAlternateInspectionRoute,
	toReroutedInspectionRequest,
} from "./inspectionModelRouting"
import {
	handleInspectionDispatchFailure,
	type InspectionRequestSender,
	isAmbiguousGatewayResponse,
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
	inspectionFixture?: { inspectionKind: InspectionKind; inspectionModel: InspectionModel },
): Promise<T> {
	// Fixtures supply their own recorder and have no database row.
	const execution = save === saveInspectionAttempt ? await loadInspectionExecution(inspectionId) : null
	const inspectionKind = execution?.inspectionKind ?? inspectionFixture?.inspectionKind

	// the Inspection's model, the fixture's, or else the environment's default for the kind
	const inspectionModel =
		execution?.inspectionModel ??
		inspectionFixture?.inspectionModel ??
		toDefaultInspectionModel(inspectionKind, defaultInspectionModel())
	const customerProvider = execution?.grant?.credential.provider
	return inspectionCallContext.run(
		{
			inspectionId,
			role,
			save,
			inspectionModel,
			inspectionKind,
			customerProvider,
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
	const inspectionModel = currentInspectionModel()
	return inspectionModel === "anthropicPremium" || inspectionModel === "anthropicStandard"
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
	): Promise<Response> => {
		const scope = inspectionCallContext.getStore()
		if (!scope) {
			return send(input, init)
		}

		const dispatch = await prepareInspectionDispatch({
			callContext: scope,
			modelRole,
			alternate: alternateAiModelAlias !== aiModelAlias,
			platformDispatch: { aiModelAlias: alternateAiModelAlias, effort, send, fallbackAiModelAlias },
			requestInput: input,
			requestOptions: init,
		})
		const modelAttempt = toAttempt(scope, dispatch, ++dispatchAttemptNumber, callId)

		// Wait for earlier verification holds before deciding whether the request fits.
		const settleVerificationCost = await reserveVerificationCost(scope.verificationBudget, dispatch.pendingCents)
		// Keep unknown dispatches reserved through the end of the batch.
		await scope.save({ ...modelAttempt }, dispatch.pendingCents).catch((error) => {
			settleVerificationCost(null)
			throw error
		})
		let hasDispatched = false
		try {
			await reserveLateScript(scope, modelAttempt.id, dispatch.pendingCents)
			// A slow reservation can outlive the activity or the model retry window.
			checkInspectionDispatchDeadline(deadlineMs, init?.signal)
			// Send, then apply the response to the attempt.
			hasDispatched = true
			const response = await dispatch.send(input, init)
			await applyInspectionReceipt(modelAttempt, response, dispatch.fallbackAiModelAlias)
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
		} catch (error) {
			// Release a reservation that never reached the provider.
			if (!hasDispatched) {
				modelAttempt.status = "failed"
				modelAttempt.costDollars = 0
				throw error
			}
			return await handleInspectionDispatchFailure(modelAttempt, error)
		} finally {
			// Return the unused reservation only for a known charge.
			settleVerificationCost(modelAttempt.costDollars)
			modelAttempt.durationMs = Date.now() - modelAttempt.startedAt
			// leave the finder receipt for the step transaction.
			if (pendingStepReceipt() !== modelAttempt && !(scope.resultKey && scope.completed === modelAttempt)) {
				// Keep an exhausted database retry out of the provider retry loop.
				await scope.save({ ...modelAttempt }).catch(() => {
					throw new Error("Inspection receipt write unconfirmed")
				})
				await releaseLateScript(scope, modelAttempt)
			}
		}
	}
	// Give every physical dispatch a fresh attempt on this logical call.
	return async (input, init) => {
		// buffer a one-shot request stream before pricing or sending any physical attempt
		const requestOptions =
			init?.body instanceof ReadableStream ? { ...init, body: await new Response(init.body).arrayBuffer() } : init
		const attempt = (alternate?: string): Promise<Response> =>
			retryInspectionModelCall(
				async (deadlineMs) => {
					const attemptInput = input instanceof Request && requestOptions?.body == null ? input.clone() : input
					// Reprice the body before dispatching on an alternate.
					const initForRoute =
						alternate && inspectionCallContext.getStore()?.inspectionPayer === "platform"
							? await toReroutedInspectionRequest(alternate, attemptInput, requestOptions)
							: requestOptions
					return sendAttempt(deadlineMs, attemptInput, initForRoute, alternate)
				},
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
 * Returns the serving route’s charge in dollars or the estimate when no receipt is available.
 */
export function completedInspectionCostDollars(estimateDollars: number): number {
	return inspectionCallContext.getStore()?.completed?.costDollars ?? estimateDollars
}

/** Returns the current successful turn for atomic settlement with the finding pass. */
export function pendingStepReceipt(): InspectionModelAttempt | undefined {
	const inspectionCall = inspectionCallContext.getStore()
	// defer settlement only for durable finder calls.
	if (
		inspectionAttempt.getStore()?.durable &&
		inspectionCall?.role === "finder" &&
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
	return {
		id: randomUUID(),
		...(inspectionCall.parallelGroup ? { parallelGroup: inspectionCall.parallelGroup } : {}),
		logicalCallId:
			inspectionCall.resultKey ??
			(inspectionCall.role === "finder" && inspectionCall.step != null
				? `${inspectionCall.inspectionId}:finder:${inspectionCall.step}`
				: callId),
		inspectionId: inspectionCall.inspectionId,
		attempt: dispatchAttemptNumber,
		role: inspectionCall.role,
		step: inspectionCall.step ?? null,
		subject: inspectionCall.subject ?? null,
		alias: dispatch.aiModelAlias,
		effort: dispatch.effort,
		payer: inspectionCall.inspectionPayer,
		startedAt: Date.now(),
		durationMs: null,
		status: "pending",
		receipt: null,
		requestedLifetime: inspectionCall.role === "finder" && isUsingAnthropicInspectionOptions() ? "5m" : null,
		effectiveLifetime: null,
		rates: dispatch.rates,
		tokens: null,
		costDollars: null,
		tools: [],
	}
}
