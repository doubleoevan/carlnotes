import { createHash, randomUUID } from "node:crypto"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type {
	InspectionCallRole,
	InspectionModelAttempt,
	InspectionToolMeasurement,
} from "@carlnotes/contracts/inspectionModelCalls"
import { type InspectionRole, toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import { inspectionGrant, loadInspectionExecution } from "@carlnotes/db/inspectionExecution"
import {
	readInspectionResult,
	saveInspectionAttempt,
	saveInspectionResult,
	saveInspectionTools,
} from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError } from "@carlnotes/server/inspectionProviderProbe"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { currentInspectionModel, type InspectionCallContext, inspectionCallContext } from "./inspectionCallContext"
import { applyInspectionReceipt } from "./inspectionModelCallUsage"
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
		return attempt().catch((error) => retryAlternateInspectionRoute(error, modelRole, aiModelAlias, attempt))
	}
}

// Save an invoice even when the parser cannot produce a reusable response.
async function generateInspectionResult<T>(
	inspectionResultContext: InspectionCallContext,
	generate: () => Promise<T>,
): Promise<T> {
	try {
		return await inspectionCallContext.run(inspectionResultContext, generate)
	} catch (error) {
		// settle the successful call without saving an unvalidated output
		if (inspectionResultContext.completed) {
			await inspectionResultContext.save({ ...inspectionResultContext.completed })
		}
		throw error
	}
}

/** Keep validated structured outputs available when a worker dies before advancing its cursor. */
export async function withInspectionResult<
	T extends { dollars: number; output: unknown; stopReason: unknown; outputIssues: unknown[] },
>(input: unknown, generateResult: () => Promise<T>): Promise<T> {
	const inspectionCall = inspectionCallContext.getStore()
	const activity = inspectionAttempt.getStore()
	if (!activity?.durable || !inspectionCall || inspectionCall.save !== saveInspectionAttempt) {
		return generateResult()
	}
	// Hash the complete request shape without persisting the prompt or a provider response.
	const digest = createHash("sha256")
		.update(JSON.stringify([inspectionCall.role, inspectionCall.inspectionModel, input]))
		.digest("hex")
	const resultKey = `result:${digest}`
	const storedResult = await readInspectionResult<T>(inspectionCall.inspectionId, resultKey)
	const resultContext: InspectionCallContext = { ...inspectionCall, resultKey, completed: undefined }
	const callResult = storedResult ?? (await generateInspectionResult(resultContext, generateResult))
	// keep the parsed result alone and exclude parser messages and raw SDK metadata.
	if (resultContext.completed) {
		const { output, stopReason, dollars } = callResult
		await saveInspectionResult(resultContext.completed, { output, stopReason, dollars, outputIssues: [] })
	}
	// Exclude this receipt when the enclosing stage reports its total.
	if (storedResult || resultContext.completed) {
		activity.settledResultDollars = (activity.settledResultDollars ?? 0) + callResult.dollars
	}
	return callResult
}

/** Restores the same recording draft and settles its receipt with the episode cost before acknowledgement. */
export async function withInspectionScriptDraft<Draft>(
	{
		podcastEpisodeId,
		chapterIndex,
		draftNumber,
	}: { podcastEpisodeId?: string; chapterIndex?: number; draftNumber?: number },
	generateDraft: () => Promise<{ scriptDraft: Draft | null; costDollars: number }>,
): Promise<{ scriptDraft: Draft | null; costDollars: number }> {
	const inspectionCall = inspectionCallContext.getStore()
	// keep unrelated callers on their original model path
	if (
		!podcastEpisodeId ||
		!inspectionAttempt.getStore()?.durable ||
		!inspectionCall ||
		inspectionCall.save !== saveInspectionAttempt
	) {
		return generateDraft()
	}
	// isolate each chapter and validation attempt within the episode
	const resultKey = `script:${podcastEpisodeId}:${chapterIndex === undefined ? "outline" : `chapter:${chapterIndex}`}:${draftNumber ?? 1}`
	const savedDraft = await readInspectionResult<{ scriptDraft: Draft | null }>(inspectionCall.inspectionId, resultKey)
	if (savedDraft) {
		return { ...savedDraft, costDollars: 0 }
	}
	// store only the parsed output, including a rejected draft, before returning to the workflow
	const draftCall: InspectionCallContext = { ...inspectionCall, resultKey, completed: undefined }
	const draft = await generateInspectionResult(draftCall, generateDraft)
	if (!draftCall.completed) {
		return draft
	}
	await saveInspectionResult(draftCall.completed, { scriptDraft: draft.scriptDraft }, podcastEpisodeId)
	return { scriptDraft: draft.scriptDraft, costDollars: 0 }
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
