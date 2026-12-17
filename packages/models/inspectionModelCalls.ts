// Track physical requests below SDK retries. No request, response body, URL or header bag reaches storage.
import { AsyncLocalStorage } from "node:async_hooks"
import { createHash, randomUUID } from "node:crypto"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type {
	InspectionCallRole,
	InspectionModelAttempt,
	InspectionToolMeasurement,
} from "@carlnotes/contracts/inspectionModelCalls"
import {
	type InspectionProvider,
	type InspectionRole,
	inspectionEffort,
	isCustomerInspectionModelAllowed,
	isSecurityInspectionModelId,
	toDefaultInspectionModel,
} from "@carlnotes/contracts/inspectionProviders"
import { inspectionGrant, loadInspectionExecution, pauseInspectionProvider } from "@carlnotes/db/inspectionExecution"
import {
	readInspectionResult,
	saveInspectionAttempt,
	saveInspectionResult,
	saveInspectionTools,
} from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError, invokeInspectionAdapter } from "@carlnotes/server/inspectionProviderProbe"
import { inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { applyInspectionReceipt } from "./inspectionModelCallUsage"
import { configuredModelId, readLiteLLMModelPrices, toCallTokenPrices } from "./litellmProxy"
import { checkInspectionDispatchDeadline, retryInspectionModelCall } from "./modelCallRetry"

// The Inspection, role, payer, model, and kind that an activity's calls run under.
type CallContext = Pick<InspectionModelAttempt, "inspectionId" | "role"> & {
	inspectionPayer: InspectionModelAttempt["payer"]
	customerProvider?: InspectionProvider
	inspectionModel: InspectionModel
	inspectionKind?: InspectionKind
	// The recorder, the nested step and its subject, and the attempt that completed.
	save: typeof saveInspectionAttempt
	step?: number
	subject?: string
	completed?: InspectionModelAttempt
	resultKey?: string
}

// One context per activity, and the fetch signature that an SDK client calls.
const context = new AsyncLocalStorage<CallContext>()
type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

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
	const inspectionModel =
		execution?.inspectionModel ?? inspectionFixture?.inspectionModel ?? toDefaultInspectionModel(inspectionKind)
	const customerProvider = execution?.grant?.credential.provider
	return context.run(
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
 * Returns the bound activity's model, so nested steps and retries use the same one, or else the kind's default model.
 */
export function currentInspectionModel(inspectionKind?: InspectionKind): InspectionModel {
	const inspectionCallScope = context.getStore()
	return (
		inspectionCallScope?.inspectionModel ??
		toDefaultInspectionModel(inspectionKind ?? inspectionCallScope?.inspectionKind)
	)
}

/**
 * Returns the kind of the bound activity's Inspection, if an Inspection or a fixture bound it.
 */
export function currentInspectionKind(): InspectionKind | undefined {
	return context.getStore()?.inspectionKind
}

/** Only Claude routes request explicit caching and compaction. */
export function isUsingAnthropicInspectionOptions(): boolean {
	// A customer connection overrides the Topic's platform choice.
	const customerProvider = context.getStore()?.customerProvider
	if (customerProvider) {
		return customerProvider === "anthropic"
	}
	const inspectionModel = currentInspectionModel()
	return inspectionModel === "anthropicPremium" || inspectionModel === "anthropicStandard"
}

/** A nested step owns its response and tool measurements, even when several steps run in parallel. */
export function withInspectionStep<T>(
	role: InspectionCallRole,
	run: () => Promise<T>,
	step?: number,
	subject?: string,
): Promise<T> {
	const parent = context.getStore()
	return parent ? context.run({ ...parent, role, step, subject, completed: undefined }, run) : run()
}

/** Add fenced UTF-8 result sizes after the model turn has returned and the tools have run. */
export async function recordInspectionTools(tools: InspectionToolMeasurement[]): Promise<void> {
	const scope = context.getStore()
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

/**
 * Extracts the JSON request body and calculates the maximum hold.
 */
export async function customerRequest(
	input: RequestInfo | URL,
	init: RequestInit | undefined,
	rates: InspectionModelAttempt["rates"],
): Promise<{ body: Record<string, unknown>; pendingCents: number }> {
	// The request body as text, from the init or from a clone of the request.
	const requestBodyText =
		init?.body !== undefined
			? await new Response(init.body).text()
			: input instanceof Request
				? await input.clone().text()
				: ""

	// Parse the body and check its output limit.
	const body = JSON.parse(requestBodyText) as Record<string, unknown>
	const maxOutputTokens = body.max_tokens ?? body.max_completion_tokens ?? 32768
	// require a whole number from 1 to 200,000 output tokens
	if (
		typeof maxOutputTokens !== "number" ||
		!Number.isSafeInteger(maxOutputTokens) ||
		maxOutputTokens <= 0 ||
		maxOutputTokens > 200000
	) {
		throw new Error("Invalid inspection output limit")
	}

	// A body that names no output limit gets the default limit.
	if (!body.max_tokens && !body.max_completion_tokens) {
		body.max_completion_tokens = maxOutputTokens
	}
	// A UTF-8 byte upper bound keeps concurrent requests within the owner's remaining hold, at the prices a prompt of
	// that bound pays.
	const promptTokenBound = Buffer.byteLength(requestBodyText) + 4096
	const callPrices = toCallTokenPrices(rates, promptTokenBound)
	const maxInputCostDollars =
		promptTokenBound *
		Math.max(callPrices.inputCostPerToken, callPrices.cacheCreationInputTokenCost, callPrices.cacheReadInputTokenCost)
	return {
		body,
		pendingCents: Math.ceil(100 * (maxInputCostDollars + maxOutputTokens * callPrices.outputCostPerToken)),
	}
}

export async function inspectionCallPrices(aiModelAlias: string): Promise<InspectionModelAttempt["rates"]> {
	// A platform call reads LiteLLM's prices for its alias.
	const scope = context.getStore()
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
	return context.getStore()?.inspectionPayer === "customer" ? 0 : dollars
}

type Dispatch = {
	aiModelAlias: string
	rates: InspectionModelAttempt["rates"]
	effort: InspectionModelAttempt["effort"]
	send: Send
	pendingCents?: number
	fallbackAiModelAlias?: string
}

// Returns how a call is sent and priced, on the platform or on the customer's connected model.
async function inspectionDispatch(
	scope: CallContext,
	modelRole: InspectionRole,
	platform: Omit<Dispatch, "rates">,
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Dispatch> {
	// a platform call is priced at its alias, and a Security call's alias must run Claude Opus
	if (scope.inspectionPayer === "platform") {
		const aliasModelPrices = await readLiteLLMModelPrices(platform.aiModelAlias)
		const modelId = configuredModelId(aliasModelPrices)
		if (scope.inspectionKind === "security" && !(modelId && isSecurityInspectionModelId(modelId))) {
			throw new Error(`Security inspections refuse ${platform.aiModelAlias}, which does not run Claude Opus`)
		}
		return { ...platform, rates: aliasModelPrices }
	}

	// a customer call runs the grant's model, which Security limits to Claude Opus on its allowed providers
	const grant = await inspectionGrant(scope.inspectionId)
	if (!grant) {
		throw new Error("Inspection provider unavailable")
	}

	// a model the inspection kind does not allow is refused
	if (
		scope.inspectionKind &&
		!isCustomerInspectionModelAllowed(scope.inspectionKind, grant.credential.provider, grant.modelId)
	) {
		throw new Error("Security inspections refuse a customer model other than Claude Opus")
	}

	// the checked request body, its pending cents, and the grant's effort for this role
	const { body, pendingCents } = await customerRequest(input, init, grant.rates)
	const effort = inspectionEffort(modelRole, grant.efforts)
	return {
		aiModelAlias: `customer-${grant.credential.provider}`,
		rates: grant.rates,
		effort,
		pendingCents,
		send: () =>
			invokeInspectionAdapter(
				{
					ownerId: grant.ownerId,
					inspectionId: scope.inspectionId,
					credential: grant.credential,
					version: grant.version,
					role: modelRole,
					effort,
					modelId: grant.modelId,
					body,
				},
				init?.signal,
			),
	}
}

/** Create one logical call per SDK client. Each retry gets an independent dispatch row. */
export function inspectionFetch(
	aiModelAlias: string,
	effort: InspectionModelAttempt["effort"],
	send: Send,
	modelRole: InspectionRole,
	fallbackAiModelAlias?: string,
): Send {
	const callId = randomUUID()
	let dispatchAttemptNumber = 0
	const sendAttempt = async (deadlineMs: number, input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const scope = context.getStore()
		if (!scope) {
			return send(input, init)
		}

		const dispatch = await inspectionDispatch(
			scope,
			modelRole,
			{ aiModelAlias, effort, send, fallbackAiModelAlias },
			input,
			init,
		)
		const modelAttempt = toAttempt(scope, dispatch, ++dispatchAttemptNumber, callId)

		// Save the attempt as pending with its hold.
		await scope.save({ ...modelAttempt }, dispatch.pendingCents)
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
			return await rejectAttempt(modelAttempt, error)
		} finally {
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
	return (input, init) =>
		retryInspectionModelCall((deadlineMs) => sendAttempt(deadlineMs, input, init), init?.signal ?? undefined)
}

// Save an invoice even when the parser cannot produce a reusable response.
async function generateInspectionResult<T>(scope: CallContext, generate: () => Promise<T>): Promise<T> {
	try {
		return await context.run(scope, generate)
	} catch (error) {
		// settle the successful call without saving an unvalidated output
		if (scope.completed) {
			await scope.save({ ...scope.completed })
		}
		throw error
	}
}

/** Keep validated structured outputs available when a worker dies before advancing its cursor. */
export async function withInspectionResult<
	T extends { dollars: number; output: unknown; stopReason: unknown; outputIssues: unknown[] },
>(input: unknown, generateResult: () => Promise<T>): Promise<T> {
	const inspectionCall = context.getStore()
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
	const resultContext: CallContext = { ...inspectionCall, resultKey, completed: undefined }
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
	const inspectionCall = context.getStore()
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
	const draftCall: CallContext = { ...inspectionCall, resultKey, completed: undefined }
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

/** Returns the current successful turn for atomic settlement with the finding pass. */
export function pendingStepReceipt(): InspectionModelAttempt | undefined {
	const inspectionCall = context.getStore()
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

function isAmbiguousGatewayResponse(status: number | undefined, costDollars: number | null = null): boolean {
	return costDollars === null && (status === 500 || status === 502 || status === 504)
}

function isSafeDispatchRetry(error: unknown): boolean {
	return error instanceof InspectionProviderError
		? isTransientDependency(error, "model") && !isAmbiguousGatewayResponse(error.status)
		: /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test((error as { code?: string } | null)?.code ?? "")
}

async function rejectAttempt(row: InspectionModelAttempt, error: unknown): Promise<never> {
	// Network failures may be billed. Preserve unresolved cost until the receipt arrives.
	row.status = "failed"
	if (row.costDollars) {
		throw new Error("Inspection response billed without a result")
	}
	// Release a hold only for a definite rejection or a connection that never opened.
	if (isSafeDispatchRetry(error)) {
		row.costDollars = 0
		throw error
	}
	// A gateway timeout and a lost transport response can both hide paid upstream work.
	if (
		error instanceof InspectionProviderError ? isAmbiguousGatewayResponse(error.status) : inspectionAttempt.getStore()
	) {
		row.status = "pending"
		throw new Error("Inspection outcome unconfirmed")
	}
	// Apply permanent rejection handling to the payer that owns this call.
	if (row.payer === "platform") {
		row.costDollars = 0
	}
	if (row.payer === "customer") {
		const reason = error instanceof InspectionProviderError ? error.reason : "unconfirmed"
		// Only an explicit rejection rules out a charge. Unknown outcomes keep the hold.
		if (reason !== "unconfirmed") {
			row.costDollars = 0
		}
		await pauseInspectionProvider(row.inspectionId, reason)
		throw new Error("Inspection provider paused")
	}
	throw error
}

function toAttempt(
	inspectionCall: CallContext,
	dispatch: Awaited<ReturnType<typeof inspectionDispatch>>,
	dispatchAttemptNumber: number,
	callId: string,
): InspectionModelAttempt {
	return {
		id: randomUUID(),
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
