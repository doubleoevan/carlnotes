// the usage of one inspection model call: the token counts its response reports, the model that served it, and what
// its tokens cost at the attempt's prices
import { createHash } from "node:crypto"
import type {
	InspectionModelAttempt,
	InspectionTokenCounts,
	ModelTokenPrices,
} from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionOpusVersion, isPublicInspectionModelId } from "@carlnotes/contracts/inspectionProviders"
import { inspectionCallContext } from "./inspectionCallContext"
import { type InspectionProviderStop, inspectionStopReason } from "./inspectionOpusRecovery"
import { configuredModelId, matchesProxyDeployment, readLiteLLMModelPrices, toCallCostDollars } from "./litellmProxy"

// The token counts that a Messages or a Chat response reports.
type Usage = {
	input_tokens?: number
	output_tokens?: number
	// Chat's counters.
	prompt_tokens?: number
	completion_tokens?: number
	prompt_tokens_details?: { cached_tokens?: number }
	// The cache counters and the usage of each pass.
	cache_creation_input_tokens?: number
	cache_read_input_tokens?: number
	cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number }
	iterations?: Usage[]
}

/**
 * Applies a model response to its attempt: its hashed request id, the alias and model that served it, and its tokens
 * and cost.
 */
export async function applyInspectionReceipt(
	row: InspectionModelAttempt,
	response: Response,
	fallbackAiModelAlias?: string,
): Promise<void> {
	const body = (await response
		.clone()
		.json()
		.catch(() => null)) as ({ id?: string; model?: unknown; usage?: Usage } & InspectionProviderStop) | null

	// Store only a hash of the response's id or request id.
	const receipt = body?.id ?? response.headers.get("request-id") ?? response.headers.get("x-request-id")
	if (typeof receipt === "string") {
		row.receipt = createHash("sha256").update(receipt).digest("hex")
	}

	// A call that LiteLLM served from the fallback alias is priced at that alias's rates.
	if (fallbackAiModelAlias && response.headers.get("x-litellm-model-group") === fallbackAiModelAlias) {
		row.alias = fallbackAiModelAlias
		row.rates = await readLiteLLMModelPrices(fallbackAiModelAlias)
	}

	// Resolve the served route after fallback, preferring the provider's returned model.
	applyServingModel(row, response, body?.model)

	// distinguish failed output from a successful answer before publishing the receipt
	const stopReason = inspectionStopReason(body, response.status, inspectionCallContext.getStore()?.inspectionKind)
	if (stopReason) {
		row.stopReason = stopReason
	}
	// A missing receipt stays unresolved. Never convert an ambiguous timeout to a free call.
	const tokens = body?.usage ? toInspectionTokenCounts(body.usage) : null
	row.status = response.ok ? (tokens ? "succeeded" : "pending") : "failed"
	row.tokens = tokens
	if (tokens) {
		applyTokenCost(row, tokens)
	}
}

function applyServingModel(
	inspectionModelAttempt: InspectionModelAttempt,
	proxyResponse: Response,
	providerModelName: unknown,
): void {
	const reportedModelId = toInspectionModelId(providerModelName)
	const servingAiModelId =
		reportedModelId ??
		toInspectionModelId(configuredModelId(inspectionModelAttempt.rates)) ??
		inspectionModelAttempt.modelId
	if (servingAiModelId) {
		inspectionModelAttempt.modelId = servingAiModelId
		// Separate a confirmed deployment from a configured alias.
		inspectionModelAttempt.modelSource = reportedModelId
			? "provider"
			: matchesProxyDeployment(inspectionModelAttempt.rates, proxyResponse)
				? "proxyReceipt"
				: "configured"
	}
}

// Keep provider model identifiers only. Reject credentials, URLs, account paths and private deployment names.
export function toInspectionModelId(providerModelName: unknown): string | undefined {
	if (typeof providerModelName !== "string" || providerModelName.length > 140) {
		return undefined
	}
	// strip provider-qualified deployment paths without recording any private component
	const opusVersion = inspectionOpusVersion(providerModelName)
	if (opusVersion && !providerModelName.includes("://") && /^[a-z0-9_.:@/-]+$/i.test(providerModelName)) {
		return `claude-opus-${opusVersion}`
	}
	// Accept only public model names and the one public Fireworks account.
	if (/^(?:gemini\/)?gemini-4-carbon$/.test(providerModelName) || /^(?:xai\/)?grok-4\.[67]$/.test(providerModelName)) {
		return providerModelName.split("/").at(-1)
	}
	if (/^(?:(?:fireworks_ai\/)?accounts\/fireworks\/models\/)?glm-5p3$/.test(providerModelName)) {
		return "glm-5p3"
	}
	// Retain the original Claude and GPT receipt formats.
	const inspectionModelId = providerModelName.replace(/^(?:anthropic\/(?=claude-)|openai\/(?=gpt-|o\d))/, "")
	return isPublicInspectionModelId(inspectionModelId) ? inspectionModelId : undefined
}

/**
 * Normalizes exclusive Messages input and inclusive Chat input. Missing counts stay unknown.
 */
export function toInspectionTokenCounts(usage: Usage): InspectionTokenCounts | null {
	const passes = usage.iterations?.length ? usage.iterations : [usage]
	// Sum one counter over every pass, or return null if any pass lacks a valid count.
	const total = (read: (pass: Usage) => number | undefined): number | null => {
		const counts = passes.map(read)
		if (
			!counts.every((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
		) {
			return null
		}

		// Every pass has a valid count.
		return counts.reduce((sum, count) => sum + count, 0)
	}

	// The cache, input, and output counters summed over the passes.
	const cacheRead = total(
		(usagePass) => usagePass.cache_read_input_tokens ?? usagePass.prompt_tokens_details?.cached_tokens,
	)
	const cacheWrite = total((usagePass) => usagePass.cache_creation_input_tokens)
	const uncachedInputTokens = total((usagePass) => usagePass.input_tokens)
	const promptTokensIncludingCache = total((usagePass) => usagePass.prompt_tokens)
	const output = total((usagePass) => usagePass.output_tokens ?? usagePass.completion_tokens)

	// Exclusive input is Messages' input, or Chat's inclusive input less the cache counts.
	const input =
		uncachedInputTokens ??
		(promptTokensIncludingCache === null ? null : promptTokensIncludingCache - (cacheRead ?? 0) - (cacheWrite ?? 0))
	if (input === null || input < 0 || output === null) {
		return null
	}
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		fiveMinuteWrites: total((usagePass) => usagePass.cache_creation?.ephemeral_5m_input_tokens),
		hourWrites: total((usagePass) => usagePass.cache_creation?.ephemeral_1h_input_tokens),
	}
}

// Keep lifetime attribution distinct from requested cache policy.
function applyTokenCost(row: InspectionModelAttempt, tokens: InspectionTokenCounts): void {
	const { fiveMinuteWrites, hourWrites } = tokens
	row.effectiveLifetime = hourWrites ? (fiveMinuteWrites ? "mixed" : "1h") : fiveMinuteWrites ? "5m" : null
	row.costDollars = toTokenCostDollars(tokens, row.rates)
}

/**
 * Returns what an attempt's token counts cost, each count at its per-token price, at the long-context prices if the
 * prompt passes their threshold.
 */
export function toTokenCostDollars(tokenCounts: InspectionTokenCounts, modelTokenPrices: ModelTokenPrices): number {
	return toCallCostDollars(
		{
			uncachedTokens: tokenCounts.input,
			cacheReadTokens: tokenCounts.cacheRead ?? 0,
			cacheWriteTokens: tokenCounts.cacheWrite ?? 0,
			outputTokens: tokenCounts.output,
		},
		modelTokenPrices,
	)
}
