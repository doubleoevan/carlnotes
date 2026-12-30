// the app's LLM model tiers, all routed through LiteLLM. litellmApiKey bills a call to the key of the call's user.
// a call with no litellmApiKey uses the master key

import { createOpenAI } from "@ai-sdk/openai"
import Anthropic from "@anthropic-ai/sdk"
import { SPENT_BUDGET_LINE } from "@carlnotes/contracts/chat"
import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import { toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import type { CustomerChat, CustomerChatRole } from "@carlnotes/db/inspectionChat"
import { EMBED_DIMENSIONS } from "@carlnotes/db/schema/scans"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { type EmbeddingModel, embed, embedMany, type LanguageModel } from "ai"
import { customerChatFetch } from "./inspectionChat"
import {
	assertSecurityInspectionModel,
	HAIKU_MODEL_ALIAS,
	INSPECTION_MODEL_BASE_ALIASES,
	type InspectionModelRole,
	SECURITY_CHAT_ALIAS,
	toInspectionModelAliases,
} from "./inspectionModelAliases"
import {
	currentInspectionKind,
	currentInspectionModel,
	inspectionCallPrices,
	inspectionFetch,
	isUsingAnthropicInspectionOptions,
} from "./inspectionModelCalls"
import { toFallbackInspectionModel } from "./inspectionModelRouting"
import { readLiteLLMModelPrices } from "./litellmProxy"
import { toErrorCauses } from "./modelCallFailure"

export { isBudgetRejection, toErrorCauses } from "./modelCallFailure"

import { PRIVATE_MODEL_OPTIONS } from "./privateModelOptions"

// how long a model request may run before the request aborts. the default sits above twice the proxy's longest model timeout
const MODEL_TIMEOUT_MS = toPositiveInteger(Bun.env.MODEL_TIMEOUT_MS, 360000)

// how long one inspection model request may run before it aborts. one turn of a long read thinks for minutes, so the
// limit is its own and sits above the proxy's 900 second timeout for the health-inspection aliases
const INSPECT_MODEL_TIMEOUT_MS = toPositiveInteger(Bun.env.INSPECT_MODEL_TIMEOUT_MS, 1_200_000)

// Only Fable scripts fall back to Opus.
const INSPECTION_SCRIPT_ALIAS = "code-inspection-model"
const INSPECTION_SCRIPT_FALLBACK_ALIAS = "code-inspection-model-fallback"

/**
 * Reserve enough output for reasoning and the reply. Full reads use high effort. Other roles respect
 * the deployment’s effort limit and the title route’s lower setting. A call’s max_tokens takes precedence.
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

/** Detects a gateway authentication rejection without exposing its response body. */
export function isModelAuthenticationRejection(error: unknown): boolean {
	return toErrorCauses(error).some((cause) => (cause as { statusCode?: unknown }).statusCode === 401)
}

/**
 * Returns whether the proxy rejected this call as invalid with a 400, such as a schema the provider rejects.
 */
export function isInvalidModelRequest(error: unknown): boolean {
	return toErrorCauses(error).some((cause) => (cause as { statusCode?: unknown }).statusCode === 400)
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

function toInspectionReasoningEffort(
	inspectionModel: InspectionModel,
	inspectionRole: InspectionModelRole,
): "low" | "high" | "xhigh" {
	if (inspectionModel === "glm5_3" || inspectionRole === "fullRead") {
		return "high"
	}
	// Use the least effort for titles where supported.
	if (inspectionRole === "inspectionFindingTitles") {
		return "low"
	}
	return inspectionModel === "gemini4Carbon" ? "high" : "xhigh"
}

/**
 * Returns the Messages client and the selected model's alias for this inspection role.
 * All providers use the proxy's Messages endpoint.
 */
export function inspectModel(
	inspectionKind: InspectionKind,
	litellmApiKey?: string,
	inspectionRole: InspectionModelRole = "inspection",
): InspectionModelClient {
	// the proxy url is always required, and the call bills the user's key or the master key
	const baseURL = Bun.env.LITELLM_BASE_URL
	const authToken = litellmApiKey ?? Bun.env.LITELLM_MASTER_KEY
	if (!baseURL || !authToken) {
		throw new Error("LITELLM_BASE_URL and LITELLM_MASTER_KEY must be set to route LLM calls through the proxy")
	}
	// respect the chosen model's reasoning limit
	const inspectionModel = currentInspectionModel(inspectionKind)
	const aiModelAlias = toInspectionModelAliases(inspectionKind, inspectionModel)[inspectionRole]
	const reasoningEffort = toInspectionReasoningEffort(inspectionModel, inspectionRole)
	// record the role's effort on each receipt
	const client = new Anthropic({
		baseURL,
		apiKey: null,
		authToken,
		fetch: inspectionFetch(
			aiModelAlias,
			reasoningEffort,
			(input, init) => fetchLiteLLMModel(input, init).then(toInspectionKeyResponse),
			inspectionRole === "inspectionFindingTitles" ? "findingTitles" : inspectionRole,
		),
		timeout: INSPECT_MODEL_TIMEOUT_MS,
		...(inspectionAttempt.getStore() ? { maxRetries: 0 } : {}),
	})
	return { client, aiModelAlias, isUsingAnthropicOptions: isUsingAnthropicInspectionOptions() }
}

/**
 * Returns the per-token prices of an inspection kind's role from the proxy's config, read before its call so the call
 * does not start if its spend could not be charged.
 */
export function readInspectionModelPrices(
	inspectionKind: InspectionKind,
	inspectionRole: InspectionModelRole = "inspection",
): Promise<ModelTokenPrices> {
	return inspectionCallPrices(toInspectionModelAliases(inspectionKind)[inspectionRole])
}

function toScriptAiModelAlias(inspectionModel: InspectionModel): string {
	return inspectionModel === "anthropicPremium"
		? INSPECTION_SCRIPT_ALIAS
		: `${INSPECTION_MODEL_BASE_ALIASES[inspectionModel]}-full`
}

/**
 * Returns the model that writes an inspection podcast episode's script, the alias its calls name, and the alias the
 * recording can fall back to. The kind's default model writes every script the platform pays for, whatever model the
 * Topic chose, so the hosts sound the same on every Inspection. A customer's key sends the call to the
 * customer's model.
 */
export function inspectionScriptModel(
	litellmApiKey?: string,
	shouldUseFallback?: boolean,
): {
	aiModel: LanguageModel
	aiModelAlias: string
	fallbackAiModelAlias?: string
} {
	// a Security Inspection bound to any model but Claude Opus throws before a call
	const inspectionKind = currentInspectionKind()
	if (inspectionKind === "security") {
		assertSecurityInspectionModel(currentInspectionModel())
	}

	// Resolve the kind’s writer before deciding whether a legacy recording may retry.
	const scriptInspectionModel = toDefaultInspectionModel(inspectionKind, defaultInspectionModel())
	const fallbackInspectionModel = toFallbackInspectionModel(scriptInspectionModel)
	const primaryAiModelAlias = toScriptAiModelAlias(scriptInspectionModel)
	// Restrict explicit script retries to the writer's provider.
	const fallbackAiModelAlias =
		scriptInspectionModel === "anthropicPremium"
			? INSPECTION_SCRIPT_FALLBACK_ALIAS
			: fallbackInspectionModel && shouldUseFallback !== undefined && inspectionKind && inspectionKind !== "security"
				? toScriptAiModelAlias(fallbackInspectionModel)
				: undefined
	// Dispatch and price the explicit retry on the same alias.
	if (shouldUseFallback && !fallbackAiModelAlias) {
		throw Error("No Inspection script fallback configured")
	}
	const aiModelAlias = (shouldUseFallback && fallbackAiModelAlias) || primaryAiModelAlias
	const client = createModelProxyClient(
		litellmApiKey,
		inspectionFetch(
			aiModelAlias,
			"high",
			(input, init) => fetchWithTimeout(input, init).then(toInspectionKeyResponse),
			"script",
			fallbackAiModelAlias,
			shouldUseFallback === undefined,
		),
	)
	return { aiModel: client.chat(aiModelAlias), aiModelAlias, fallbackAiModelAlias }
}

const providerKeyErrors = [
	[
		/Missing xAI API Key|(?:XAIException|api\.x\.ai).*(?:invalid_api_key|Incorrect API key|Invalid API key)/i,
		"INSPECTION_XAI_API_KEY",
	],
	[/Missing Gemini API Key|GeminiException.*(?:API_KEY_INVALID|API key not valid)/i, "GEMINI_API_KEY"],
	[
		/Missing Fireworks(?: AI)? API Key|Fireworks(?:AI)?Exception.*(?:invalid_api_key|Invalid API key)/i,
		"FIREWORKS_API_KEY",
	],
	[/Missing OpenAI API Key|OpenAIException.*(?:invalid_api_key|Incorrect API key)/s, "INSPECTION_OPENAI_API_KEY"],
] as const

/** Name the missing provider setting only when the upstream service identifies itself. */
export async function toInspectionKeyResponse(proxyResponse: Response): Promise<Response> {
	if (proxyResponse.status !== 401) {
		return proxyResponse
	}

	// The proxy can also reject a user’s virtual key with a 401.
	const errorBody = await proxyResponse.clone().text()
	const apiKeySetting = providerKeyErrors.find(([errorPattern]) => errorPattern.test(errorBody))?.[1]
	if (apiKeySetting) {
		return Response.json(
			{
				type: "error",
				error: { type: "authentication_error", message: `Check ${apiKeySetting} on the LiteLLM service.` },
			},
			{ status: 401 },
		)
	}
	const anthropicKeyMessage = errorBody.includes("Missing Anthropic API Key")
		? MISSING_INSPECTION_KEY_LINE
		: errorBody.includes("AnthropicException") && errorBody.includes("invalid x-api-key")
			? REJECTED_INSPECTION_KEY_LINE
			: null

	// any other 401 passes through, and a key's 401 returns its line
	if (!anthropicKeyMessage) {
		return proxyResponse
	}
	return Response.json(
		{ type: "error", error: { type: "authentication_error", message: anthropicKeyMessage } },
		{ status: 401 },
	)
}

// the score model needs room for reasoning and structured output
export const SCORE_OUTPUT_TOKENS = 8192

// bound reasoning for short structured writing tasks
export const LOW_REASONING_PROVIDER_OPTIONS = { openai: { reasoningEffort: "low" } }

/**
 * Routes each SDK dispatch to the inspection adapter with the owner's tested model.
 */
export function customerChatModel(customerChat: CustomerChat, chatRole: CustomerChatRole): LanguageModel {
	return createModelProxyClient(
		"adapter",
		customerChatFetch(customerChat, chatRole),
		"https://inspection.invalid",
	).chat("inspection-chat")
}

// the key a chat model call bills, and the inspection kind of the Topic a reply reads, if any
type ChatModelOptions = { litellmApiKey?: string; inspectionKind?: InspectionKind | null }

/**
 * Returns the platform chat model for replies and attached image descriptions. A reply on a
 * Security Topic runs on the Security chat alias instead.
 */
export function chatModel({ litellmApiKey, inspectionKind }: ChatModelOptions = {}): LanguageModel {
	return createModelProxyClient(litellmApiKey).chat(inspectionKind === "security" ? SECURITY_CHAT_ALIAS : "chat-model")
}

/**
 * Returns the existing Haiku deployment for grading outputs written by other models.
 */
export function haikuModel(): LanguageModel {
	return createModelProxyClient().chat(HAIKU_MODEL_ALIAS)
}

/**
 * Returns the embedding model behind LiteLLM's embed-model alias, qwen3-embedding-8b.
 */
function embedModel(litellmApiKey?: string): EmbeddingModel {
	return createModelProxyClient(litellmApiKey).embeddingModel("embed-model")
}

// the key an embedding call bills, and how many times the AI SDK retries it
type BatchEmbeddingOptions = {
	litellmApiKey?: string
	maxRetries?: number
	abortSignal?: AbortSignal
}

// report usage only on a single metered query
export type EmbedOptions = BatchEmbeddingOptions & { onUsage?: (embeddingTokenCount: number) => void }

/**
 * Embeds one text and returns its vector, cut to the schema's width and scaled to unit length.
 */
export async function embedVector(
	embeddingText: string,
	{
		litellmApiKey,
		maxRetries: maxEmbeddingRetries,
		abortSignal: embeddingAbortSignal,
		onUsage: onEmbeddingUsage,
	}: EmbedOptions = {},
): Promise<number[]> {
	// embed through the proxy, then reduce to the schema's width
	const { embedding: embeddingVector, usage: embeddingUsage } = await embed({
		model: embedModel(litellmApiKey),
		value: embeddingText,
		maxRetries: maxEmbeddingRetries,
		abortSignal: embeddingAbortSignal,
		...PRIVATE_MODEL_OPTIONS,
	})
	onEmbeddingUsage?.(embeddingUsage.tokens)
	return toSchemaVector(embeddingVector)
}

/**
 * Embeds many texts in one embedMany call and returns each vector reduced like embedVector's, in the input order.
 */
export async function embedVectors(
	embeddingTexts: string[],
	{ litellmApiKey, maxRetries: maxEmbeddingRetries, abortSignal: embeddingAbortSignal }: BatchEmbeddingOptions = {},
): Promise<number[][]> {
	// embed through the proxy, then reduce each vector to the schema's width
	const { embeddings: embeddingVectors } = await embedMany({
		model: embedModel(litellmApiKey),
		values: embeddingTexts,
		maxRetries: maxEmbeddingRetries,
		abortSignal: embeddingAbortSignal,
	})
	return embeddingVectors.map(toSchemaVector)
}

/**
 * Embeds private routing text on its owner's required key without recording input or vectors in telemetry.
 */
export async function embedPrivateVectors(
	privateEmbeddingTexts: string[],
	{
		litellmApiKey,
		maxRetries: maxEmbeddingRetries,
		abortSignal: embeddingAbortSignal,
	}: BatchEmbeddingOptions & { litellmApiKey: string },
): Promise<number[][]> {
	if (!litellmApiKey) {
		throw new Error("Private embeddings require the owner's key")
	}
	// stable embedding input keeps relevance ordering consistent between pages
	const { embeddings: privateEmbeddingVectors } = await embedMany({
		model: embedModel(litellmApiKey),
		values: privateEmbeddingTexts,
		maxRetries: maxEmbeddingRetries,
		abortSignal: embeddingAbortSignal,
		...PRIVATE_MODEL_OPTIONS,
	})
	return privateEmbeddingVectors.map(toSchemaVector)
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
	baseURL = Bun.env.LITELLM_BASE_URL,
): ReturnType<typeof createOpenAI> {
	// only platform clients default to the master key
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
