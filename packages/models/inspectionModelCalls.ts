// Track physical requests below SDK retries. No request, response body, URL or header bag reaches storage.
import { AsyncLocalStorage } from "node:async_hooks"
import { createHash, randomUUID } from "node:crypto"
import { DEFAULT_INSPECTION_MODEL, type InspectionModel } from "@carlnotes/contracts/enums"
import type {
	InspectionCallRole,
	InspectionModelAttempt,
	InspectionTokenCounts,
	InspectionToolMeasurement,
} from "@carlnotes/contracts/inspectionModelCalls"
import {
	type InspectionProvider,
	type InspectionRole,
	inspectionEffort,
} from "@carlnotes/contracts/inspectionProviders"
import { inspectionGrant, loadInspectionExecution, pauseInspectionProvider } from "@carlnotes/db/inspectionExecution"
import { saveInspectionAttempt, saveInspectionTools } from "@carlnotes/db/inspectionModelCalls"
import { InspectionProviderError, invokeInspectionAdapter } from "@carlnotes/server/inspectionProviderProbe"
import { configuredModelId, readLiteLLMModelPrices } from "./litellmProxy"

type CallContext = Pick<InspectionModelAttempt, "inspectionId" | "role"> & {
	inspectionPayer: InspectionModelAttempt["payer"]
	customerProvider?: InspectionProvider
	inspectionModel: InspectionModel
	save: typeof saveInspectionAttempt
	step?: number
	subject?: string
	completed?: InspectionModelAttempt
}
const context = new AsyncLocalStorage<CallContext>()
type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** Bind consecutive calls to their activity without sharing state across concurrent inspections. */
export async function withInspectionCalls<T>(
	inspectionId: string,
	role: InspectionCallRole,
	run: () => Promise<T>,
	save = saveInspectionAttempt,
): Promise<T> {
	// Fixtures supply their own recorder and have no database row.
	const execution = save === saveInspectionAttempt ? await loadInspectionExecution(inspectionId) : null
	const inspectionModel = execution?.inspectionModel ?? DEFAULT_INSPECTION_MODEL
	const customerProvider = execution?.grant?.credential.provider
	return context.run(
		{
			inspectionId,
			role,
			save,
			inspectionModel,
			customerProvider,
			inspectionPayer: customerProvider ? "customer" : "platform",
		},
		run,
	)
}

/** Nested steps and retries use the same model as their activity. */
export function currentInspectionModel(): InspectionModel {
	return context.getStore()?.inspectionModel ?? DEFAULT_INSPECTION_MODEL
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

type Usage = {
	input_tokens?: number
	output_tokens?: number
	prompt_tokens?: number
	completion_tokens?: number
	prompt_tokens_details?: { cached_tokens?: number }
	cache_creation_input_tokens?: number
	cache_read_input_tokens?: number
	cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number }
	iterations?: Usage[]
}

// Messages reports exclusive input. Chat reports inclusive input. An absent counter is not a measured zero.
function toCounts(usage: Usage): InspectionTokenCounts | null {
	const passes = usage.iterations?.length ? usage.iterations : [usage]
	const total = (read: (pass: Usage) => number | undefined): number | null => {
		const counts = passes.map(read)
		if (
			!counts.every((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
		) {
			return null
		}
		return counts.reduce((sum, count) => sum + count, 0)
	}
	const cacheRead = total((p) => p.cache_read_input_tokens ?? p.prompt_tokens_details?.cached_tokens)
	const cacheWrite = total((p) => p.cache_creation_input_tokens)
	const ordinary = total((p) => p.input_tokens)
	const inclusive = total((p) => p.prompt_tokens)
	const output = total((p) => p.output_tokens ?? p.completion_tokens)
	const input = ordinary ?? (inclusive === null ? null : inclusive - (cacheRead ?? 0) - (cacheWrite ?? 0))
	if (input === null || input < 0 || output === null) {
		return null
	}
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		fiveMinuteWrites: total((p) => p.cache_creation?.ephemeral_5m_input_tokens),
		hourWrites: total((p) => p.cache_creation?.ephemeral_1h_input_tokens),
	}
}

// Restrict the adapter to the JSON payload. Never forward SDK authentication or network settings.
async function customerRequest(
	input: RequestInfo | URL,
	init: RequestInit | undefined,
	rates: InspectionModelAttempt["rates"],
): Promise<{ body: Record<string, unknown>; pendingCents: number }> {
	const raw =
		init?.body !== undefined
			? await new Response(init.body).text()
			: input instanceof Request
				? await input.clone().text()
				: ""
	const body = JSON.parse(raw) as Record<string, unknown>
	const limit = body.max_tokens ?? body.max_completion_tokens ?? 32768
	if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit <= 0 || limit > 200000) {
		throw new Error("Invalid inspection output limit")
	}
	if (!body.max_tokens && !body.max_completion_tokens) {
		body.max_completion_tokens = limit
	}
	// A UTF-8 byte upper bound keeps concurrent requests within the owner's remaining hold.
	const inputCost =
		(Buffer.byteLength(raw) + 4096) *
		Math.max(rates.inputCostPerToken, rates.cacheCreationInputTokenCost, rates.cacheReadInputTokenCost)
	return { body, pendingCents: Math.ceil(100 * (inputCost + limit * rates.outputCostPerToken)) }
}

export async function inspectionCallPrices(aiModelAlias: string): Promise<InspectionModelAttempt["rates"]> {
	const scope = context.getStore()
	if (scope?.inspectionPayer !== "customer") {
		return readLiteLLMModelPrices(aiModelAlias)
	}
	const grant = await inspectionGrant(scope.inspectionId)
	if (!grant) {
		throw new Error("Inspection provider unavailable")
	}
	return grant.rates
}

// The owner ledger already includes customer script usage.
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
async function inspectionDispatch(
	scope: CallContext,
	modelRole: InspectionRole,
	platform: Omit<Dispatch, "rates">,
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Dispatch> {
	if (scope.inspectionPayer === "platform") {
		return { ...platform, rates: await readLiteLLMModelPrices(platform.aiModelAlias) }
	}
	const grant = await inspectionGrant(scope.inspectionId)
	if (!grant) {
		throw new Error("Inspection provider unavailable")
	}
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
		await scope.save({ ...row }, dispatch.pendingCents)
		try {
			const response = await dispatch.send(input, init)
			await applyInspectionReceipt(row, response, dispatch.fallbackAiModelAlias)
			if (response.ok) {
				scope.completed = row
			}
			return response
		} catch (error) {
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

// Keep provider model identifiers only. Reject credentials, URLs, account paths and private deployment names.
function toInspectionModelId(value: unknown): string | undefined {
	if (typeof value !== "string" || value.length > 140) {
		return undefined
	}
	const id = value.replace(/^(?:anthropic|openai)\//, "")
	return /^(?:claude-|gpt-|o[1-9](?:-|$))[a-z0-9._-]*$/i.test(id) ? id : undefined
}

// Read a clone so that the SDK still receives the original response.
export async function applyInspectionReceipt(
	row: InspectionModelAttempt,
	response: Response,
	fallbackAiModelAlias?: string,
): Promise<void> {
	const body = (await response
		.clone()
		.json()
		.catch(() => null)) as { id?: string; model?: unknown; usage?: Usage } | null
	const receipt = body?.id ?? response.headers.get("request-id") ?? response.headers.get("x-request-id")
	if (typeof receipt === "string") {
		row.receipt = createHash("sha256").update(receipt).digest("hex")
	}
	if (fallbackAiModelAlias && response.headers.get("x-litellm-model-group") === fallbackAiModelAlias) {
		row.alias = fallbackAiModelAlias
		row.rates = await readLiteLLMModelPrices(fallbackAiModelAlias)
	}

	// Resolve the served route after fallback, preferring the provider's returned model.
	const reportedId = toInspectionModelId(body?.model)
	const modelId = reportedId ?? toInspectionModelId(configuredModelId(row.rates))
	if (modelId) {
		row.modelId = modelId
		row.modelSource = reportedId ? "provider" : "configured"
	}

	// A missing receipt stays unresolved. Never convert an ambiguous timeout to a free call.
	const tokens = body?.usage ? toCounts(body.usage) : null
	row.status = response.ok ? (tokens ? "succeeded" : "pending") : "failed"
	row.tokens = tokens
	if (tokens) {
		applyTokenCost(row, tokens)
	}
}

// Keep lifetime attribution distinct from requested cache policy.
function applyTokenCost(row: InspectionModelAttempt, tokens: InspectionTokenCounts): void {
	const { input: ordinary, cacheRead, cacheWrite, output, fiveMinuteWrites, hourWrites } = tokens
	const price = row.rates
	row.effectiveLifetime = hourWrites ? (fiveMinuteWrites ? "mixed" : "1h") : fiveMinuteWrites ? "5m" : null
	row.costDollars =
		ordinary * price.inputCostPerToken +
		(cacheRead ?? 0) * price.cacheReadInputTokenCost +
		(cacheWrite ?? 0) * price.cacheCreationInputTokenCost +
		output * price.outputCostPerToken
}
