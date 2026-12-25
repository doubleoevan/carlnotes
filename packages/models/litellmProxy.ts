// the LiteLLM proxy's admin api: create a budgeted key, delete one, read one's spend and budget, and read an alias's
// per-token prices

import { createHash } from "node:crypto"
import {
	GROK_SHORT_PROMPT_TOKEN_LIMIT,
	OPENAI_SHORT_PROMPT_TOKEN_LIMIT,
} from "@carlnotes/contracts/inspectionEstimates"
import type { CallTokenPrices, ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionAttempt, retryRemoteRead } from "@carlnotes/server/inspectionRetry"

// how long a proxy admin call may run before it counts as failed
const LITELLM_ADMIN_TIMEOUT_MS = 5000

// a key's recorded spend and its maximum budget in dollars. a key with no maximum budget has a null budget
export type LiteLLMKeyBudget = { spendDollars: number; maxBudgetDollars: number | null }

// how long this process keeps the proxy's prices before it reads them again, so an alias moved to another model in the
// config and a proxy restart price the next calls at the new model's rates with no deploy
const MODEL_PRICES_KEPT_MS = 5 * 60 * 1000

// the proxy's prices by alias, and when this process started reading them
let modelPricesRead: { startedAtMs: number; pricesByAlias: Promise<Map<string, ModelTokenPrices>> } | null = null

/**
 * Creates a virtual key for a user at the user's monthly budget. The proxy never resets the key's spend on its own.
 * The spend starts again at zero only when the monthly budget reset or a plan or budget change replaces the key.
 */
export async function provisionLiteLLMKey(email: string, budgetCents: number): Promise<string> {
	// ask the proxy for a budgeted key aliased to the user's email and the creation time
	const { baseURL, masterKey } = litellmConfig()
	const response = await fetch(`${baseURL}/key/generate`, {
		method: "POST",
		headers: authHeaders(masterKey),
		// the key is the user's, aliased to their email and the creation time, at their budget in dollars
		body: JSON.stringify({
			user_id: email,
			key_alias: `user:${email}:${Date.now()}`,
			max_budget: budgetCents / 100,
		}),
		signal: AbortSignal.timeout(LITELLM_ADMIN_TIMEOUT_MS),
	})
	// Keep the proxy response body out of logs.
	if (!response.ok) {
		console.error(`litellm key/generate failed: ${response.status}`)
		throw new Error(`litellm key/generate failed: ${response.status}`)
	}
	const { key } = (await response.json()) as { key: string }
	return key
}

/**
 * Deletes a virtual key from the proxy, so nothing can spend what is left of its budget.
 */
export async function deleteLiteLLMKey(key: string): Promise<void> {
	// ask the proxy to delete the key
	const { baseURL, masterKey } = litellmConfig()
	const response = await fetch(`${baseURL}/key/delete`, {
		method: "POST",
		headers: authHeaders(masterKey),
		body: JSON.stringify({ keys: [key] }),
		signal: AbortSignal.timeout(LITELLM_ADMIN_TIMEOUT_MS),
	})

	// a key that the proxy does not know is already deleted
	if (response.status === 404) {
		return
	}

	// Keep the proxy response body out of logs.
	if (!response.ok) {
		console.error(`litellm key/delete failed: ${response.status}`)
		throw new Error(`litellm key/delete failed: ${response.status}`)
	}
}

/**
 * Reads a key's recorded spend and maximum budget.
 * Returns null if the proxy is unreachable, times out, or does not know the key.
 */
export async function readLiteLLMKeyBudget(key: string): Promise<LiteLLMKeyBudget | null> {
	try {
		// ask the proxy for the key's recorded spend and maximum budget
		const { baseURL, masterKey } = litellmConfig()
		const response = await fetch(`${baseURL}/key/info?key=${encodeURIComponent(key)}`, {
			headers: authHeaders(masterKey),
			signal: AbortSignal.timeout(LITELLM_ADMIN_TIMEOUT_MS),
		})
		// a failed response, such as for a key that the proxy does not know, reads as an unknown budget
		if (!response.ok) {
			return null
		}

		// return the spend and the maximum budget. a response with no spend reads as an unknown budget
		const { info } = (await response.json()) as { info?: { spend?: number; max_budget?: number | null } }
		if (typeof info?.spend !== "number") {
			return null
		}
		return { spendDollars: info.spend, maxBudgetDollars: info.max_budget ?? null }
	} catch {
		// a network failure or a timeout reads as an unknown budget
		return null
	}
}

/**
 * Reads a key's recorded spend in dollars, or null if the proxy is unreachable, times out, or does not know the key.
 */
export async function readLiteLLMKeySpend(key: string): Promise<number | null> {
	// read the key's budget and return its spend
	const litellmKeyBudget = await readLiteLLMKeyBudget(key)
	return litellmKeyBudget?.spendDollars ?? null
}

/**
 * Returns an alias's per-token prices from the proxy's /model/info, which lists the costs that litellm-config.yaml
 * sets, so the config is their one copy. Throws an error that names the alias if the proxy lists no full price for it.
 */
export async function readLiteLLMModelPrices(alias: string): Promise<ModelTokenPrices> {
	// read the proxy's prices again once the kept read is older than its time to live
	const nowMs = Date.now()
	if (!modelPricesRead || nowMs - modelPricesRead.startedAtMs > MODEL_PRICES_KEPT_MS) {
		const pricesRead = { startedAtMs: nowMs, pricesByAlias: fetchModelPrices() }
		modelPricesRead = pricesRead
		// a failed read is not kept, so the next call reads again
		pricesRead.pricesByAlias.catch(() => {
			if (modelPricesRead === pricesRead) {
				modelPricesRead = null
			}
		})
	}

	// an alias with no full price cannot be charged, so its call does not start
	const prices = (await modelPricesRead.pricesByAlias).get(alias)
	if (!prices) {
		throw new Error(
			`LiteLLM lists no input, cache read, cache write, and output cost for ${alias}. Set all four in litellm-config.yaml and restart the proxy`,
		)
	}
	return prices
}

// a call's token counts: its uncached input, its cache reads and writes, and its output
export type CallTokenCounts = {
	uncachedTokens: number
	cacheReadTokens: number
	cacheWriteTokens: number
	outputTokens: number
}

/**
 * Returns what a call's tokens cost: each count at its per-token price, at the long-context prices if the prompt
 * passes their threshold.
 */
export function toCallCostDollars(tokenCounts: CallTokenCounts, prices: ModelTokenPrices): number {
	// the prompt picks the prices
	const { uncachedTokens, cacheReadTokens, cacheWriteTokens, outputTokens } = tokenCounts
	const callPrices = toCallTokenPrices(prices, uncachedTokens + cacheReadTokens + cacheWriteTokens)

	// each count at its price
	return (
		uncachedTokens * callPrices.inputCostPerToken +
		cacheReadTokens * callPrices.cacheReadInputTokenCost +
		cacheWriteTokens * callPrices.cacheCreationInputTokenCost +
		outputTokens * callPrices.outputCostPerToken
	)
}

/**
 * Returns the prices that a call pays: the long-context prices if its prompt passes their threshold, otherwise the
 * short-context ones. A call's prompt is its uncached input plus its cache reads and writes, as LiteLLM counts it.
 */
export function toCallTokenPrices(prices: ModelTokenPrices, promptTokens: number): CallTokenPrices {
	const { longContext, ...shortContext } = prices
	if (!longContext || promptTokens <= longContext.promptTokenThreshold) {
		return shortContext
	}
	const { promptTokenThreshold: _promptTokenThreshold, ...longContextPrices } = longContext
	return longContextPrices
}

/**
 * Returns the alias that served a call, which the proxy names in a response header and which is a fallback alias if
 * the proxy fell back, or the alias the call named if the header is missing.
 */
export function toServedAlias(headers: Record<string, string> | undefined, alias: string): string {
	return headers?.["x-litellm-model-group"] || alias
}

/**
 * Forgets the prices this process read, so the next read asks the proxy again.
 */
export function forgetLiteLLMModelPrices(): void {
	modelPricesRead = null
}

// Keep the public model ID with the exact price snapshot, without changing the rates saved for billing.
const modelByPriceSnapshot = new WeakMap<ModelTokenPrices, string>()
export function configuredModelId(prices: ModelTokenPrices): string | undefined {
	return modelByPriceSnapshot.get(prices)
}
// Match the opaque proxy response to the exact price snapshot without saving deployment IDs in receipts.
const deploymentByPriceSnapshot = new WeakMap<ModelTokenPrices, string>()
export function matchesProxyDeployment(prices: ModelTokenPrices, response: Response): boolean {
	const deployment = response.headers.get("x-litellm-model-id")
	return !!deployment && deploymentByPriceSnapshot.get(prices) === deployment
}

function rememberDeployment(tokenPrices: ModelTokenPrices, modelInfo: unknown): void {
	const deploymentId = (modelInfo as { id?: unknown }).id
	if (typeof deploymentId === "string") {
		deploymentByPriceSnapshot.set(tokenPrices, deploymentId)
	}
}
// Keep the identity on the same snapshot as the prices, even across overlapping refreshes.
const identityByPriceSnapshot = new WeakMap<ModelTokenPrices, string>()
/** Identify a resolved deployment without retaining provider credentials or configuration. */
export async function readModelIdentity(alias: string): Promise<string> {
	const tokenPrices = await readLiteLLMModelPrices(alias)
	const identity = identityByPriceSnapshot.get(tokenPrices)
	if (!identity) {
		throw new Error("Inspection model identity unavailable")
	}
	return identity
}
// the proxy's /model/info read as each alias's four prices, leaving out an alias that lists fewer than four
async function fetchModelPrices(): Promise<Map<string, ModelTokenPrices>> {
	// ask the proxy for every alias and its model info
	const { baseURL, masterKey } = litellmConfig()
	const fetchModelInfo = (signal?: AbortSignal): Promise<Response> =>
		fetch(`${baseURL}/model/info`, {
			headers: authHeaders(masterKey),
			signal: signal
				? AbortSignal.any([signal, AbortSignal.timeout(LITELLM_ADMIN_TIMEOUT_MS)])
				: AbortSignal.timeout(LITELLM_ADMIN_TIMEOUT_MS),
		})
	const modelInfoResponse = inspectionAttempt.getStore()
		? await retryRemoteRead("model", fetchModelInfo)
		: await fetchModelInfo()
	if (!modelInfoResponse.ok) {
		throw Object.assign(new Error(`litellm model/info failed: ${modelInfoResponse.status}`), {
			status: modelInfoResponse.status,
		})
	}

	// keep each alias whose four costs are numbers
	const { data: modelEntries } = (await modelInfoResponse.json()) as {
		data?: {
			model_name?: unknown
			model_info?: unknown
			litellm_params?: { model?: string; reasoning_effort?: string }
		}[]
	}

	// each alias's prices, from its routes
	const pricesByAlias = new Map<string, ModelTokenPrices>()
	const seenAliases = new Set<string>()
	for (const { model_name: aiModelAlias, model_info: modelInfo, litellm_params: routeSettings } of modelEntries ?? []) {
		if (typeof aiModelAlias !== "string") {
			continue
		}
		// Count every deployment, including those that omit rates.
		if (seenAliases.has(aiModelAlias) && aiModelAlias.includes("inspection")) {
			pricesByAlias.delete(aiModelAlias)
			continue
		}
		// Require complete rates before pricing the route.
		const hasMultipleDeployments = seenAliases.has(aiModelAlias)
		seenAliases.add(aiModelAlias)
		const tokenPrices = toModelTokenPrices(modelInfo, routeSettings?.model)
		if (!tokenPrices) {
			continue
		}
		// Save rates even when a general-purpose route has no model ID.
		pricesByAlias.set(aiModelAlias, tokenPrices)
		if (!routeSettings?.model) {
			continue
		}
		// Preserve the exact model behind a single priced route.
		if (!hasMultipleDeployments) {
			modelByPriceSnapshot.set(tokenPrices, routeSettings.model)
			rememberDeployment(tokenPrices, modelInfo)
		}
		identityByPriceSnapshot.set(
			tokenPrices,
			createHash("sha256")
				.update(JSON.stringify([aiModelAlias, routeSettings.model, routeSettings.reasoning_effort]))
				.digest("hex"),
		)
	}

	return pricesByAlias
}

// the threshold in a long-context price's key, such as the 272 of input_cost_per_token_above_272k_tokens
const LONG_CONTEXT_PRICE_KEY_PATTERN = /^input_cost_per_token_above_(\d+)k_tokens$/

// an alias's model info as its four prices and its long-context prices, or null if any short-context price is not a
// number. long-context prices count only if all four are numbers at one threshold
function toModelTokenPrices(modelInfo: unknown, providerModelId?: string): ModelTokenPrices | null {
	// the four short-context prices
	const modelInfoFields = (modelInfo ?? {}) as Record<string, unknown>
	const shortContextPrices = toCallTokenPriceFields(modelInfoFields, "")
	if (!shortContextPrices) {
		return null
	}

	// ignore the empty price fields the proxy includes for other prompt lengths
	const tokenLimitInThousands = Object.entries(modelInfoFields)
		.filter(([, tokenPrice]) => typeof tokenPrice === "number")
		.map(([priceKey]) => LONG_CONTEXT_PRICE_KEY_PATTERN.exec(priceKey)?.[1])
		.find((tokenLimit) => tokenLimit !== undefined)

	// the long-context prices at that threshold, beside the short-context ones
	const longContextPrices = tokenLimitInThousands
		? toCallTokenPriceFields(modelInfoFields, `_above_${tokenLimitInThousands}k_tokens`)
		: null
	// check the model's prices before reserving funds
	const isGrokModel = /^(?:xai\/)?grok-4\.[67]$/.test(providerModelId ?? "")
	const isAstraOrSolModel = /^(?:openai\/)?gpt-6\.[23]-(?:astra|sol)$/.test(providerModelId ?? "")
	// check where the long prompt price starts
	const configuredTokenLimit = Number(tokenLimitInThousands) * 1000
	if (
		(isGrokModel && configuredTokenLimit !== GROK_SHORT_PROMPT_TOKEN_LIMIT + 1) ||
		(isAstraOrSolModel && configuredTokenLimit !== OPENAI_SHORT_PROMPT_TOKEN_LIMIT)
	) {
		return null
	}
	// reject a partially priced tier
	if (!longContextPrices) {
		return tokenLimitInThousands ? null : shortContextPrices
	}
	// charge Grok's higher price starting at exactly 200,000 tokens
	return {
		...shortContextPrices,
		longContext: {
			...longContextPrices,
			promptTokenThreshold: isGrokModel ? GROK_SHORT_PROMPT_TOKEN_LIMIT : configuredTokenLimit,
		},
	}
}

// the four prices whose keys end in the suffix, or null if any of them is not a number
function toCallTokenPriceFields(
	modelInfoFields: Record<string, unknown>,
	priceKeySuffix: string,
): CallTokenPrices | null {
	const tokenPrices = {
		inputCostPerToken: modelInfoFields[`input_cost_per_token${priceKeySuffix}`],
		cacheReadInputTokenCost: modelInfoFields[`cache_read_input_token_cost${priceKeySuffix}`],
		cacheCreationInputTokenCost: modelInfoFields[`cache_creation_input_token_cost${priceKeySuffix}`],
		outputCostPerToken: modelInfoFields[`output_cost_per_token${priceKeySuffix}`],
	}
	return Object.values(tokenPrices).every(
		(tokenPrice) => typeof tokenPrice === "number" && Number.isFinite(tokenPrice) && tokenPrice >= 0,
	)
		? (tokenPrices as CallTokenPrices)
		: null
}

// the proxy base url and master key, required for every admin call
function litellmConfig(): { baseURL: string; masterKey: string } {
	const baseURL = Bun.env.LITELLM_BASE_URL
	const masterKey = Bun.env.LITELLM_MASTER_KEY
	if (!baseURL || !masterKey) {
		throw new Error("LITELLM_BASE_URL and LITELLM_MASTER_KEY must be set to manage user keys")
	}
	return { baseURL, masterKey }
}

// the master-key auth headers for the proxy admin api
function authHeaders(masterKey: string): Record<string, string> {
	return { Authorization: `Bearer ${masterKey}`, "Content-Type": "application/json" }
}

/**
 * Reads many keys' recorded spends in one call. A key that the proxy no longer lists has no entry. Returns null if the
 * read fails.
 */
export async function readLiteLLMSpends(keys: string[]): Promise<Map<string, number> | null> {
	const litellmKeyBudgets = await readLiteLLMKeyBudgets(keys)
	return litellmKeyBudgets && new Map([...litellmKeyBudgets].map(([key, { spendDollars }]) => [key, spendDollars]))
}

/**
 * Reads many keys' recorded spends and maximum budgets in one call. Each one is matched only to its requested key,
 * because a rotated key can share an owner with an older one. A key that the proxy no longer lists has no entry.
 * Returns null if the read fails.
 */
export async function readLiteLLMKeyBudgets(keys: string[]): Promise<Map<string, LiteLLMKeyBudget> | null> {
	try {
		const { baseURL, masterKey } = litellmConfig()
		const response = await fetch(`${baseURL}/v2/key/info`, {
			method: "POST",
			headers: authHeaders(masterKey),
			signal: AbortSignal.timeout(LITELLM_ADMIN_TIMEOUT_MS),
			body: JSON.stringify({ keys }),
		})
		if (!response.ok) {
			return null
		}

		// each key by its hash
		const { info } = (await response.json()) as {
			info: { token?: string; key_hash?: string; spend: number; max_budget?: number | null }[]
		}
		const byHash = new Map(keys.map((key) => [createHash("sha256").update(key).digest("hex"), key]))

		// each key's budget, and null if a row names no requested key, has no finite spend, or repeats a key
		const litellmKeyBudgets = new Map<string, LiteLLMKeyBudget>()
		for (const row of info) {
			const key = byHash.get(row.key_hash ?? row.token ?? "")
			if (!key || !Number.isFinite(row.spend) || litellmKeyBudgets.has(key)) {
				return null
			}

			// keep the key's spend and its budget, null for a key without one
			litellmKeyBudgets.set(key, { spendDollars: row.spend, maxBudgetDollars: row.max_budget ?? null })
		}
		return litellmKeyBudgets
	} catch {
		return null
	}
}
