// Track physical requests below SDK retries. No request, response body, URL or header bag reaches storage.
import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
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
import { saveInspectionAttempt, saveInspectionTools } from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError, invokeInspectionAdapter } from "@carlnotes/server/inspectionProviderProbe"
import { applyInspectionReceipt } from "./inspectionModelCallUsage"
import { configuredModelId, readLiteLLMModelPrices, toCallTokenPrices } from "./litellmProxy"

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
	const logicalCallId = randomUUID()
	let attempt = 0
	return async (input, init) => {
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
		const row: InspectionModelAttempt = {
			id: randomUUID(),
			logicalCallId,
			inspectionId: scope.inspectionId,
			attempt: ++attempt,
			role: scope.role,
			step: scope.step ?? null,
			subject: scope.subject ?? null,
			alias: dispatch.aiModelAlias,
			effort: dispatch.effort,
			payer: scope.inspectionPayer,
			startedAt: Date.now(),
			durationMs: null,
			status: "pending",
			receipt: null,
			requestedLifetime: scope.role === "finder" && isUsingAnthropicInspectionOptions() ? "5m" : null,
			effectiveLifetime: null,
			rates: dispatch.rates,
			tokens: null,
			costDollars: null,
			tools: [],
		}

		// Save the attempt as pending with its hold.
		await scope.save({ ...row }, dispatch.pendingCents)
		try {
			// Send, then apply the response to the attempt.
			const response = await dispatch.send(input, init)
			await applyInspectionReceipt(row, response, dispatch.fallbackAiModelAlias)
			if (response.ok) {
				scope.completed = row
			}
			return response
		} catch (error) {
			// Reject a failed attempt.
			return await rejectAttempt(row, error)
		} finally {
			row.durationMs = Date.now() - row.startedAt
			await scope.save({ ...row })
		}
	}
}

async function rejectAttempt(row: InspectionModelAttempt, error: unknown): Promise<never> {
	// Network failures may be billed. Preserve unresolved cost until the receipt arrives.
	row.status = "failed"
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
