// the app's LLM model tiers, all routed through LiteLLM. litellmApiKey bills a call to the key of the call's user.
// a call with no litellmApiKey uses the master key

import { createOpenAI } from "@ai-sdk/openai"
import Anthropic from "@anthropic-ai/sdk"
import { SPENT_BUDGET_LINE } from "@carlnotes/contracts/chat"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import { isInspectionModelAllowed } from "@carlnotes/contracts/inspectionProviders"
import { EMBED_DIMENSIONS } from "@carlnotes/db/schema/scans"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { type EmbeddingModel, embed, embedMany, type LanguageModel } from "ai"
import {
	currentInspectionKind,
	currentInspectionModel,
	inspectionCallPrices,
	inspectionFetch,
	isUsingAnthropicInspectionOptions,
} from "./inspectionModelCalls"
import { type ModelTokenPrices, readLiteLLMModelPrices, readModelIdentity } from "./litellmProxy"
import { isBudgetExhaustedBody } from "./modelCallFailure"
import { PRIVATE_MODEL_OPTIONS } from "./privateModelOptions"

// how long a model request may run before the request aborts. the default sits above twice the proxy's longest model timeout
const MODEL_TIMEOUT_MS = toPositiveInteger(Bun.env.MODEL_TIMEOUT_MS, 360000)

// how long one inspection model request may run before it aborts. one turn of a long read thinks for minutes, so the
// limit is its own and sits above the proxy's 900 second timeout for the health-inspection aliases
const INSPECT_MODEL_TIMEOUT_MS = toPositiveInteger(Bun.env.INSPECT_MODEL_TIMEOUT_MS, 1_200_000)

// Full and incremental reads, verification and titles can use different reasoning effort.
export type InspectionModelRole = "fullRead" | "incrementalRead" | "inspection" | "inspectionFindingTitles"

// Performance and Tech Stack share the original Fable routes.
const sharedInspectionAliases = {
	fullRead: "health-inspection-performance-full",
	incrementalRead: "health-inspection-performance-incremental",
	inspection: "health-inspection-performance",
	inspectionFindingTitles: "health-inspection-finding-titles",
}
const INSPECTION_KIND_ALIASES: Record<InspectionKind, Record<InspectionModelRole, string>> = {
	performance: sharedInspectionAliases,
	upgrades: sharedInspectionAliases,
	quality: {
		fullRead: "health-inspection-quality-full",
		incrementalRead: "health-inspection-quality-incremental",
		inspection: "health-inspection-quality",
		inspectionFindingTitles: "health-inspection-finding-titles",
	},
	// Security calls Claude Opus alone, titles included, on aliases of its own
	security: {
		fullRead: "health-inspection-security-full",
		incrementalRead: "health-inspection-security-incremental",
		inspection: "health-inspection-security",
		inspectionFindingTitles: "health-inspection-security-titles",
	},
}

// Keep existing Fable aliases stable so incremental reads can reuse their baselines.
const INSPECTION_MODEL_BASE_ALIASES = {
	anthropicStandard: "health-inspection-standard",
	openaiPremium: "health-inspection-openai-premium",
	openaiStandard: "health-inspection-openai-standard",
} as const

// the alias that a Security Topic's chat reply calls, which the proxy runs on Claude Opus
export const SECURITY_CHAT_ALIAS = "health-inspection-security-chat"

// every alias a Security call may name, with the standard model's full-read alias that the podcast episode script calls
// and the Security chat alias
export const SECURITY_INSPECTION_ALIASES: readonly string[] = [
	...Object.values(INSPECTION_KIND_ALIASES.security),
	`${INSPECTION_MODEL_BASE_ALIASES.anthropicStandard}-full`,
	SECURITY_CHAT_ALIAS,
]

// Each alternative model shares one route for incremental reads and verification.
export function toInspectionModelAliases(
	inspectionKind: InspectionKind,
	inspectionModel: InspectionModel = currentInspectionModel(inspectionKind),
): Record<InspectionModelRole, string> {
	// Security maps every role to its own Claude Opus aliases, and refuses any other bound model
	if (inspectionKind === "security") {
		assertSecurityInspectionModel(inspectionModel)
		return INSPECTION_KIND_ALIASES.security
	}

	// the premium Anthropic model runs the inspection kind's own aliases
	if (inspectionModel === "anthropicPremium") {
		return INSPECTION_KIND_ALIASES[inspectionKind]
	}

	// every other model runs its own base alias for each role
	const aiModelAlias = INSPECTION_MODEL_BASE_ALIASES[inspectionModel]
	return {
		fullRead: `${aiModelAlias}-full`,
		incrementalRead: aiModelAlias,
		inspection: aiModelAlias,
		inspectionFindingTitles:
			inspectionModel === "anthropicStandard"
				? sharedInspectionAliases.inspectionFindingTitles
				: `${aiModelAlias}-titles`,
	}
}

/** Throw before any call if a Security inspection is bound to a model other than Claude Opus. */
function assertSecurityInspectionModel(inspectionModel: InspectionModel): void {
	if (!isInspectionModelAllowed("security", inspectionModel)) {
		throw new Error(`Security inspections run on Claude Opus alone, not ${inspectionModel}`)
	}
}

// Only Fable scripts fall back to Opus.
const INSPECTION_SCRIPT_ALIAS = "code-inspection-model"
const INSPECTION_SCRIPT_FALLBACK_ALIAS = "code-inspection-model-fallback"

/**
 * The output tokens every call to an inspection kind's alias asks for. litellm-config.yaml runs the full read's alias at
 * high effort and the others at xhigh, where Anthropic advises at least 64,000 so the thinking and the result both fit,
 * and a call's own max_tokens outranks the proxy's.
 */
export const INSPECTION_OUTPUT_TOKENS = 64_000

// what an inspection fails with if the proxy has no INSPECTION_ANTHROPIC_API_KEY, or Anthropic rejects it
const MISSING_INSPECTION_KEY_LINE =
	"INSPECTION_ANTHROPIC_API_KEY is not set on the LiteLLM service, so inspections cannot call their models. Set it and restart the proxy."
const REJECTED_INSPECTION_KEY_LINE =
	"Anthropic rejected the INSPECTION_ANTHROPIC_API_KEY on the LiteLLM service, so inspections cannot call their models. Replace it and restart the proxy."

// LiteLLM accepts Messages requests for both providers.
export type InspectionModelClient = { client: Anthropic; aiModelAlias: string; isUsingAnthropicOptions: boolean }

// the SDK's rewrite of a JSON Schema into what structured outputs accept: each oneOf as anyOf, every object closed, and
// each length, count, and range limit moved into its description. the caller's own schema still checks the output
export { transformJSONSchema as toStructuredOutputSchema } from "@anthropic-ai/sdk/lib/transform-json-schema"

// the Anthropic SDK's types that an inspection's calls build and read, so no other file imports the SDK
export type { Anthropic }

// what a spent budget tells the user, whether the gate caught it up front or the proxy rejected the call partway through a chat turn
export const SPENT_BUDGET_REJECTION = `${SPENT_BUDGET_LINE} Top up to keep chatting.`

// what carl posts if his chat turn broke for any other reason
export const MODEL_CHAT_TURN_FAILED_REJECTION = "Carl couldn't answer that one. Mention him again to retry."

/**
 * Returns whether the proxy rejected this call because the caller's key has spent its budget.
 */
export function isBudgetRejection(error: unknown): boolean {
	// read the whole error chain. the AI SDK wraps the proxy's response, and a retry wrapper may wrap the AI SDK's
	// error again
	for (const errorCause of toErrorCauses(error)) {
		const { statusCode, responseBody } = errorCause as { statusCode?: unknown; responseBody?: unknown }
		if (statusCode !== 429 && statusCode !== 422) {
			continue
		}
		// LiteLLM uses both statuses for budget exhaustion. the body distinguishes other proxy errors
		if (typeof responseBody === "string" && isBudgetExhaustedBody(responseBody)) {
			return true
		}
	}
	return false
}

/** Detects a gateway authentication rejection without exposing its response body. */
export function isModelAuthenticationRejection(error: unknown): boolean {
	return toErrorCauses(error).some((cause) => (cause as { statusCode?: unknown }).statusCode === 401)
}

/**
 * Returns the error itself, whatever it wraps, and whatever a retry collected.
 */
export function toErrorCauses(error: unknown, seenErrors = new Set<unknown>()): unknown[] {
	if (typeof error !== "object" || error === null || seenErrors.has(error)) {
		return []
	}
	seenErrors.add(error)
	// the error cause follows cause and fans out through an AggregateError's list
	const { cause, errors } = error as { cause?: unknown; errors?: unknown }
	const nestedErrors = Array.isArray(errors) ? errors : []
	return [
		error,
		...toErrorCauses(cause, seenErrors),
		...nestedErrors.flatMap((nestedError) => toErrorCauses(nestedError, seenErrors)),
	]
}

/**
 * Returns the cheap model, which handles high-volume inference like query generation and first-pass scoring.
 */
export function cheapModel(litellmApiKey?: string): LanguageModel {
	return createModelProxyClient(litellmApiKey).chat("cheap-model")
}

/**
 * Returns the per-token prices of the Security chat alias from the proxy's config on a Security Topic, or null for any
 * other chat, whose calls cost the chat rate. Throws an error if the proxy lists no full price for the alias.
 */
export async function readSecurityChatPrices(inspectionKind?: InspectionKind | null): Promise<ModelTokenPrices | null> {
	return inspectionKind === "security" ? readLiteLLMModelPrices(SECURITY_CHAT_ALIAS) : null
}

/**
 * Returns the premium model, which re-scores promoted Resources and writes relevance explanations and podcast scripts.
 */
export function scoreModel(litellmApiKey?: string): LanguageModel {
	return createModelProxyClient(litellmApiKey).chat("score-model")
}

/**
 * Returns the Messages client and the selected model's alias for this inspection role.
 * Both providers use the proxy's Messages endpoint.
 */
export function inspectModel(
	inspectionKind: InspectionKind,
	litellmApiKey?: string,
	role: InspectionModelRole = "inspection",
): InspectionModelClient {
	// the proxy url is always required, and the call bills the user's key or the master key
	const baseURL = Bun.env.LITELLM_BASE_URL
	const authToken = litellmApiKey ?? Bun.env.LITELLM_MASTER_KEY
	if (!baseURL || !authToken) {
		throw new Error("LITELLM_BASE_URL and LITELLM_MASTER_KEY must be set to route LLM calls through the proxy")
	}
	const aiModelAlias = toInspectionModelAliases(inspectionKind)[role]
	const client = new Anthropic({
		baseURL,
		apiKey: null,
		authToken,
		fetch: inspectionFetch(
			aiModelAlias,
			role === "fullRead" ? "high" : role === "inspectionFindingTitles" ? "low" : "xhigh",
			(input, init) => fetchLiteLLMModel(input, init).then(toInspectionKeyResponse),
			role === "inspectionFindingTitles" ? "findingTitles" : role,
		),
		timeout: INSPECT_MODEL_TIMEOUT_MS,
	})
	return { client, aiModelAlias, isUsingAnthropicOptions: isUsingAnthropicInspectionOptions() }
}

/**
 * Returns the per-token prices of an inspection kind's role from the proxy's config, read before its call so the call
 * does not start if its spend could not be charged.
 */
export function readInspectionModelPrices(
	inspectionKind: InspectionKind,
	role: InspectionModelRole = "inspection",
): Promise<ModelTokenPrices> {
	return inspectionCallPrices(toInspectionModelAliases(inspectionKind)[role])
}

/**
 * Returns the model that writes every inspection kind's podcast episode script, the alias its calls name, and the alias
 * the proxy falls back to.
 */
export function inspectionScriptModel(litellmApiKey?: string): {
	aiModel: LanguageModel
	aiModelAlias: string
	fallbackAiModelAlias?: string
} {
	// Price the script against the model that served it. A Security script runs on Claude Opus with no fallback
	const inspectionModel = currentInspectionModel()
	if (currentInspectionKind() === "security") {
		assertSecurityInspectionModel(inspectionModel)
	}

	// the premium model writes on the script alias with its fallback, and every other model on its full-read alias
	const aiModelAlias =
		inspectionModel === "anthropicPremium"
			? INSPECTION_SCRIPT_ALIAS
			: `${INSPECTION_MODEL_BASE_ALIASES[inspectionModel]}-full`
	const fallbackAiModelAlias = inspectionModel === "anthropicPremium" ? INSPECTION_SCRIPT_FALLBACK_ALIAS : undefined
	const client = createModelProxyClient(
		litellmApiKey,
		inspectionFetch(
			aiModelAlias,
			"high",
			(input, init) => fetchWithTimeout(input, init).then(toInspectionKeyResponse),
			"script",
			fallbackAiModelAlias,
		),
	)
	return { aiModel: client.chat(aiModelAlias), aiModelAlias, fallbackAiModelAlias }
}

/** Name the missing provider setting only when the upstream service identifies itself. */
export async function toInspectionKeyResponse(response: Response): Promise<Response> {
	if (response.status !== 401) {
		return response
	}

	// The proxy can also reject a user’s virtual key with a 401.
	const body = await response.clone().text()
	if (
		body.includes("Missing OpenAI API Key") ||
		(body.includes("OpenAIException") && (body.includes("invalid_api_key") || body.includes("Incorrect API key")))
	) {
		return Response.json(
			{
				type: "error",
				error: { type: "authentication_error", message: "Check INSPECTION_OPENAI_API_KEY on the LiteLLM service." },
			},
			{ status: 401 },
		)
	}
	const line = body.includes("Missing Anthropic API Key")
		? MISSING_INSPECTION_KEY_LINE
		: body.includes("AnthropicException") && body.includes("invalid x-api-key")
			? REJECTED_INSPECTION_KEY_LINE
			: null

	// any other 401 passes through, and a key's 401 returns its line
	if (!line) {
		return response
	}
	return Response.json({ type: "error", error: { type: "authentication_error", message: line } }, { status: 401 })
}

// the score model needs room for reasoning and structured output
export const SCORE_OUTPUT_TOKENS = 8192

// bound reasoning for short structured writing tasks
export const LOW_REASONING_PROVIDER_OPTIONS = { openai: { reasoningEffort: "low" } }

// the key a chat model call bills, and the inspection kind of the Topic a reply reads, if any
type ChatModelOptions = { litellmApiKey?: string; inspectionKind?: InspectionKind | null }

/**
 * Returns the chat model, which writes every chat reply and describes the images that a user attaches. A reply on a
 * Security Topic runs on the Security chat alias instead.
 */
export function chatModel({ litellmApiKey, inspectionKind }: ChatModelOptions = {}): LanguageModel {
	return createModelProxyClient(litellmApiKey).chat(inspectionKind === "security" ? SECURITY_CHAT_ALIAS : "chat-model")
}

/**
 * Returns the embedding model behind LiteLLM's embed-model alias, qwen3-embedding-8b.
 */
function embedModel(litellmApiKey?: string): EmbeddingModel {
	return createModelProxyClient(litellmApiKey).embeddingModel("embed-model")
}

// the key an embedding call bills, and how many times the AI SDK retries it
export type EmbedOptions = { litellmApiKey?: string; maxRetries?: number; abortSignal?: AbortSignal }

/**
 * Embeds one text and returns its vector, cut to the schema's width and scaled to unit length.
 */
export async function embedVector(
	text: string,
	{ litellmApiKey, maxRetries, abortSignal }: EmbedOptions = {},
): Promise<number[]> {
	// embed through the proxy, then reduce to the schema's width
	const { embedding } = await embed({ model: embedModel(litellmApiKey), value: text, maxRetries, abortSignal })
	return toSchemaVector(embedding)
}

/**
 * Embeds many texts in one embedMany call and returns each vector reduced like embedVector's, in the input order.
 */
export async function embedVectors(
	texts: string[],
	{ litellmApiKey, maxRetries, abortSignal }: EmbedOptions = {},
): Promise<number[][]> {
	// embed through the proxy, then reduce each vector to the schema's width
	const { embeddings } = await embedMany({ model: embedModel(litellmApiKey), values: texts, maxRetries, abortSignal })
	return embeddings.map(toSchemaVector)
}

/**
 * Embeds private routing text on its owner's required key without recording input or vectors in telemetry.
 */
export async function embedPrivateVectors(
	texts: string[],
	{ litellmApiKey, maxRetries, abortSignal }: EmbedOptions & { litellmApiKey: string },
): Promise<number[][]> {
	if (!litellmApiKey) {
		throw new Error("Private embeddings require the owner's key")
	}
	// stable embedding input keeps relevance ordering consistent between pages
	const { embeddings } = await embedMany({
		model: embedModel(litellmApiKey),
		values: texts,
		maxRetries,
		abortSignal,
		...PRIVATE_MODEL_OPTIONS,
	})
	return embeddings.map(toSchemaVector)
}

/**
 * Sends a LiteLLM inference request with message redaction enabled.
 */
export function fetchLiteLLMModel(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	// enforce redaction after the SDK and the caller have set their request headers
	const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
	headers.delete("litellm-disable-message-redaction")
	headers.set("x-litellm-enable-message-redaction", "true")
	return fetch(input, { ...init, headers })
}

// reduce one raw proxy vector to the schema's width
function toSchemaVector(embedding: number[]): number[] {
	// a vector shorter than the schema's width means a model or config change. fail loud instead of silently padding
	if (embedding.length < EMBED_DIMENSIONS) {
		throw new Error(`embedding model returned ${embedding.length} dimensions, need at least ${EMBED_DIMENSIONS}`)
	}
	return toUnitVector(embedding.slice(0, EMBED_DIMENSIONS))
}

// scale a vector to unit length so cosine distance stays correct after truncation
function toUnitVector(vector: number[]): number[] {
	// calculate the magnitude, then scale each component by it. a zero vector has no direction to normalize
	const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
	if (magnitude === 0) {
		return vector
	}
	return vector.map((value) => value / magnitude)
}

// build the OpenAI-compatible LLM client on demand, from the proxy url in the env and the user's key or the master key,
// with the model proxy's bounded fetch unless the caller gives its own
function createModelProxyClient(
	litellmApiKey?: string,
	proxyFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = fetchWithTimeout,
): ReturnType<typeof createOpenAI> {
	// LiteLLM is OpenAI-compatible. the proxy url is always required
	const baseURL = Bun.env.LITELLM_BASE_URL
	const apiKey = litellmApiKey ?? Bun.env.LITELLM_MASTER_KEY
	if (!baseURL || !apiKey) {
		throw new Error("LITELLM_BASE_URL and LITELLM_MASTER_KEY must be set to route LLM calls through the proxy")
	}
	return createOpenAI({ baseURL, apiKey, fetch: proxyFetch as typeof fetch })
}

// the model proxy's fetch, bounded by the model timeout. a request that outlives it aborts and surfaces as failed
function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	// honor the caller's own abort signal too, so whichever fires first wins
	const timeoutSignal = AbortSignal.timeout(MODEL_TIMEOUT_MS)
	const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
	return fetchLiteLLMModel(input, { ...init, signal })
}

/** Identify the deployment behind the existing inspection alias for ranking. */
export function readInspectionRankIdentity(inspectionKind: InspectionKind): Promise<string> {
	return readModelIdentity(toInspectionModelAliases(inspectionKind).inspection)
}

/** Invalidate the next incremental read if either inspection deployment has changed. */
export async function readInspectionAliasIdentity(
	inspectionKind: InspectionKind,
	inspectionModel?: InspectionModel,
): Promise<string> {
	const aiModelAliases = toInspectionModelAliases(inspectionKind, inspectionModel)
	return (
		await Promise.all([readModelIdentity(aiModelAliases.fullRead), readModelIdentity(aiModelAliases.incrementalRead)])
	).join(".")
}
