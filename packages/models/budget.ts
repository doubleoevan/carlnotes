// the best-effort dollar rates for paid calls, and what a model call, speech, or a transcription costs

import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import type { LanguageModelUsage } from "ai"
import { toCallCostDollars, toCallTokenPrices } from "./litellmProxy"

// best-effort dollar rates for the soft limit and the per-stage breakdown. LiteLLM meters the authoritative spend
export const EMBED_COST_PER_MILLION_TOKENS = 0.1
export const FIRECRAWL_COST_PER_FETCH = 0.001

type TokenUsage = {
	inputTokens?: number
	outputTokens?: number
	totalTokens?: number
	inputTokenDetails?: { cacheReadTokens?: number }
}
type TokenRates = { input: number; cached: number; output: number }

// Price cache reads once. The output total already includes billed reasoning.
export function generationCost(usage: TokenUsage, rates: TokenRates): number {
	if (usage.inputTokens === undefined || usage.outputTokens === undefined) {
		return tokenCost(usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0), rates.output)
	}

	// Bound the discount by the actual input.
	const cached = Math.min(usage.inputTokens, Math.max(0, usage.inputTokenDetails?.cacheReadTokens ?? 0))
	return (
		tokenCost(usage.inputTokens - cached, rates.input) +
		tokenCost(cached, rates.cached) +
		tokenCost(usage.outputTokens, rates.output)
	)
}

/** Price high-volume requests at the Standard rates configured for MiniMax M3. */
export function cheapModelCost(usage: TokenUsage): number {
	return generationCost(usage, { input: 0.3, cached: 0.06, output: 1.2 })
}

export const GLM_STANDARD_RATES = { input: 1.4, cached: 0.26, output: 4.4 }

/** Price GLM calls, including structured responses rejected after generation. */
export function premiumModelCost(usage: TokenUsage): number {
	return generationCost(usage, GLM_STANDARD_RATES)
}

// what the X API's pay-per-use plan bills for each resource a read returns: a post, or a user from a lookup or an
// expansion. X bills nothing per request
export const X_COST_PER_POST_READ = 0.005
export const X_COST_PER_USER_READ = 0.01

// a chat turn's rates, one for the reply's tokens and one for each live web search the turn runs
export const CHAT_COST_PER_MILLION_TOKENS = 4.0
export const TOPIC_CHAT_RATES = { input: 3, cached: 0.3, output: 15 }
export const EXA_COST_PER_SEARCH = 0.007

// the Gemini tiers that a speech call can run on.
// Google bills flex at half the standard price, and a flex call may wait for capacity
export type SpeechTier = "standard" | "flex"

// Google's standard speech rates in dollars per million tokens through 2026-12-31.
// Google doubles the rates on 2027-01-01
const SPEECH_INPUT_COST_PER_MILLION_TOKENS = 0.5
const SPEECH_AUDIO_COST_PER_MILLION_TOKENS = 9
const SPEECH_RATES_DOUBLE_AT = Date.UTC(2027, 0, 1)

// what a flex call's text input costs, as a multiplier on the standard rate.
// the value is what LiteLLM charges a key
const FLEX_INPUT_RATE_MULTIPLIER = 0.5

// what a flex call's audio output costs, as a multiplier on the standard rate.
// LiteLLM charges flex audio at the full rate, and Google bills flex audio at half
const FLEX_AUDIO_RATE_MULTIPLIER = 1

// one speech call to price. its tier, its text input and audio output tokens, and when it was recorded
export type SpeechCostOptions = { speechTier: SpeechTier; inputTokens: number; audioTokens: number; recordedAt?: Date }

// Google's transcription rates in dollars per million tokens, for the audio and text input and the transcript output.
// the app prices a transcription itself for its spend row, and LiteLLM's Gemini pass-through charges the key for the
// same call from its own price table
const TRANSCRIPTION_INPUT_COST_PER_MILLION_TOKENS = 2
const TRANSCRIPTION_OUTPUT_COST_PER_MILLION_TOKENS = 12

// one sampling pass of an Anthropic Messages call, in the token fields that Anthropic's usage reports
type InspectModelTokens = {
	input_tokens: number
	output_tokens: number
	cache_read_input_tokens?: number | null
	cache_creation_input_tokens?: number | null
}

// an Anthropic Messages call's usage. a call that compacted lists each sampling pass, the compaction among them, in
// iterations
export type InspectModelUsage = InspectModelTokens & { iterations?: readonly InspectModelTokens[] | null }

// what one topic image render costs in dollars, by model: Google's per-image price at the 1K size
export const TOPIC_IMAGE_COST_DOLLARS: Record<string, number> = {
	"gemini-3.1-flash-lite-image": 0.034,
	"gemini-3.1-flash-image": 0.067,
}

// what one topic image render costs in dollars at the 2K size, by the models that draw at it: Google's per-image price
// for 1,680 image tokens
export const TOPIC_IMAGE_2K_COST_DOLLARS: Record<string, number> = {
	"gemini-3.1-flash-image": 0.101,
}

// what one minute of podcast episode film costs to render in dollars. one film minute took 79 cpu seconds on a laptop
// core, so about 160 on a Northflank vCPU, which is 0.044 vCPU hours at $0.01667 each, or $0.00074. the worker's
// memory for the same time adds about $0.0002, so the rate is rounded up to a tenth of a cent
export const TOPIC_VIDEO_DOLLARS_PER_MINUTE = 0.001

// one transcription call to price. its audio and text input tokens and its transcript output tokens
export type TranscriptionCostOptions = { inputTokens: number; outputTokens: number }

// about how many characters of English text one token holds
const CHARS_PER_TOKEN = 4

/**
 * A rough token count for text of the given length, for a cost estimate made before or without a model's usage.
 */
export function toEstimatedTokens(charCount: number): number {
	return Math.ceil(charCount / CHARS_PER_TOKEN)
}

/**
 * A best-effort dollar estimate from token usage. LiteLLM tracks the authoritative spend.
 */
export function tokenCost(tokens: number, ratePerMillion: number): number {
	return (tokens / 1_000_000) * ratePerMillion
}

/**
 * Estimates the dollars that LiteLLM charges a key for one speech call, at the tier's rates on the recording date.
 */
export function speechCost({
	speechTier,
	inputTokens,
	audioTokens,
	recordedAt = new Date(),
}: SpeechCostOptions): number {
	// price each kind of token at the standard rate, times the flex multiplier on flex, and double the total after 2027
	const dateRateMultiplier = recordedAt.getTime() >= SPEECH_RATES_DOUBLE_AT ? 2 : 1
	const isFlexTier = speechTier === "flex"
	const inputDollars =
		tokenCost(inputTokens, SPEECH_INPUT_COST_PER_MILLION_TOKENS) * (isFlexTier ? FLEX_INPUT_RATE_MULTIPLIER : 1)
	const audioDollars =
		tokenCost(audioTokens, SPEECH_AUDIO_COST_PER_MILLION_TOKENS) * (isFlexTier ? FLEX_AUDIO_RATE_MULTIPLIER : 1)
	return (inputDollars + audioDollars) * dateRateMultiplier
}

/**
 * Returns the dollars that Google charges for one transcription call.
 */
export function transcriptionCost({ inputTokens, outputTokens }: TranscriptionCostOptions): number {
	return (
		tokenCost(inputTokens, TRANSCRIPTION_INPUT_COST_PER_MILLION_TOKENS) +
		tokenCost(outputTokens, TRANSCRIPTION_OUTPUT_COST_PER_MILLION_TOKENS)
	)
}

/**
 * Returns the dollars that LiteLLM charges a key for one Anthropic Messages call at its alias's prices, which the proxy
 * reads from litellm-config.yaml. Anthropic reports a cache read and a cache write apart from the uncached input. A call
 * that lists its sampling passes is priced pass by pass, so a compaction's own tokens are charged too. A pass whose
 * prompt passes the alias's long-context threshold pays its long-context prices for every token.
 */
export function inspectModelCost(usage: InspectModelUsage, prices: ModelTokenPrices): number {
	// each pass at the four prices its prompt pays
	const passes = usage.iterations?.length ? usage.iterations : [usage]
	return passes.reduce(
		(dollars, pass) =>
			dollars +
			toCallCostDollars(
				{
					uncachedTokens: pass.input_tokens,
					cacheReadTokens: pass.cache_read_input_tokens ?? 0,
					cacheWriteTokens: pass.cache_creation_input_tokens ?? 0,
					outputTokens: pass.output_tokens,
				},
				prices,
			),
		0,
	)
}

/**
 * Returns the dollars that LiteLLM charges a key for one AI SDK call at its alias's prices: its uncached input, its
 * cache reads and writes, and its output, at the long-context prices if its prompt passes their threshold. A usage
 * with no input breakdown prices all its input as uncached.
 */
export function aliasModelCost(usage: LanguageModelUsage, prices: ModelTokenPrices): number {
	// the input split by the cache, with the uncached part whatever the reads and writes leave
	const { cacheReadTokens = 0, cacheWriteTokens = 0 } = usage.inputTokenDetails ?? {}
	const uncachedTokens =
		usage.inputTokenDetails?.noCacheTokens ?? Math.max(0, (usage.inputTokens ?? 0) - cacheReadTokens - cacheWriteTokens)

	// each kind of token at the price its prompt pays
	return toCallCostDollars(
		{ uncachedTokens, cacheReadTokens, cacheWriteTokens, outputTokens: usage.outputTokens ?? 0 },
		prices,
	)
}

// Preserve the served price separately from the estimate for unpriced setup tokens.
export type ChatReplySpend = { totalTokens: number; costDollars: number }

/**
 * Returns what a chat call spent at the Security chat alias's prices, or undefined for a call with no Security chat
 * prices, whose tokens cost the chat rate.
 */
export function toSecurityChatSpend(
	usage: LanguageModelUsage,
	securityChatPrices: ModelTokenPrices | null,
): ChatReplySpend | undefined {
	if (!securityChatPrices) {
		return undefined
	}
	return { totalTokens: usage.totalTokens ?? 0, costDollars: aliasModelCost(usage, securityChatPrices) }
}

// one chat call's largest input and output in tokens, and the Security chat alias's prices on a Security Topic
export type MaxChatCallDollarsOptions = {
	inputTokens: number
	outputTokens: number
	securityChatPrices?: ModelTokenPrices | null
}

/**
 * Returns the largest cost of one chat call: its tokens at the chat rate, or at the Security chat alias's prices with
 * each input token at the higher of the uncached and the cache write price.
 */
export function maxChatCallDollars({
	inputTokens,
	outputTokens,
	securityChatPrices,
}: MaxChatCallDollarsOptions): number {
	// Allow the full Topic chat output price even on a short input.
	if (!securityChatPrices) {
		return generationCost({ inputTokens, outputTokens }, TOPIC_CHAT_RATES)
	}

	// the input at its higher price and the output at its own, at the prices the input's size pays
	const callPrices = toCallTokenPrices(securityChatPrices, inputTokens)
	const inputCostPerToken = Math.max(callPrices.inputCostPerToken, callPrices.cacheCreationInputTokenCost)
	return inputTokens * inputCostPerToken + outputTokens * callPrices.outputCostPerToken
}
