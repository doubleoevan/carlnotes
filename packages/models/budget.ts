// what one Scan may spend and what it has spent

import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import { readDollarSetting, toPositiveInteger } from "@carlnotes/server/envSettings"
import { type LanguageModelUsage, NoObjectGeneratedError } from "ai"
import { toCallCostDollars, toCallTokenPrices } from "./litellmProxy"

// the per-Scan spend limit, covering everything that the Scan charges during ingestion, embedding, fetch, and scoring
const SCAN_BUDGET_USD = readDollarSetting("SCAN_BUDGET_USD", 0.5)

// the approximate limit on how many resources one Scan can score, bounding the paid fetch-and-scoring section
export const MAX_SCORED_RESOURCES_PER_SCAN = toPositiveInteger(Bun.env.MAX_SCORED_RESOURCES_PER_SCAN, 30)

// best-effort dollar rates for the soft limit and the per-stage breakdown. LiteLLM meters the authoritative spend
export const EMBED_COST_PER_MILLION_TOKENS = 0.1
export const CHEAP_COST_PER_MILLION_TOKENS = 0.2
const PREMIUM_INPUT_COST_PER_MILLION_TOKENS = 1.4
const PREMIUM_OUTPUT_COST_PER_MILLION_TOKENS = 4.4
export const FIRECRAWL_COST_PER_FETCH = 0.001

/**
 * Prices score-model usage at its configured uncached input and output rates.
 */
export function premiumModelCost(usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number }): number {
	if (usage.inputTokens === undefined || usage.outputTokens === undefined) {
		return tokenCost(usage.totalTokens ?? 0, PREMIUM_OUTPUT_COST_PER_MILLION_TOKENS)
	}
	// price the input and the output at their own rates
	return (
		tokenCost(usage.inputTokens, PREMIUM_INPUT_COST_PER_MILLION_TOKENS) +
		tokenCost(usage.outputTokens, PREMIUM_OUTPUT_COST_PER_MILLION_TOKENS)
	)
}

/**
 * Records billed structured-output failures before passing the error to its caller.
 */
export function chargeScoringFailure(budget: Budget, stage: "scoringCheap" | "scoringPremium", error: unknown): never {
	if (NoObjectGeneratedError.isInstance(error) && error.usage) {
		charge(
			budget,
			stage,
			stage === "scoringPremium"
				? premiumModelCost(error.usage)
				: tokenCost(error.usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS),
		)
	}
	throw error
}

// what one tweet costs to read through xdataapi.io: one credit per tweet, from its $10 starter pack of 80,000 credits.
// an empty or failed request costs nothing
export const X_COST_PER_READ = 0.000125

// a chat turn's rates, one for the reply's tokens and one for each live web search the turn runs
export const CHAT_COST_PER_MILLION_TOKENS = 4.0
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

// the per-stage dollar breakdown recorded on the Scan
export type StageCosts = {
	ingestion: number
	embedding: number
	fetch: number
	scoringCheap: number
	scoringPremium: number
}

// the fetch outcome for one Resource: content reused within the ttl, revalidated by a 304, or freshly fetched
export type FetchOutcome = "reused" | "revalidated" | "fetched"
export type FetchOutcomeCounts = { reusedCount: number; revalidatedCount: number; fetchedCount: number }

// the running budget for an entire Scan. reservedDollars is what the Resources in its paid section have reserved and
// not yet released, which only lives within one attempt
export type Budget = {
	spentDollars: number
	reservedDollars: number
	limitDollars: number
	stageCosts: StageCosts
	maxScoredResources: number
	fetchCounts: FetchOutcomeCounts
	// the moment after which no model call in this stage attempt waits to try again, or null for no deadline
	modelCallWaitDeadlineAt: number | null
}

// the budget a heartbeat checkpoints, which includes settled spend only
export type CheckpointBudget = Omit<Budget, "reservedDollars" | "modelCallWaitDeadlineAt">

/**
 * A fresh budget at this Scan's configured limits, with every total at zero.
 */
export function newBudget(): Budget {
	return {
		spentDollars: 0,
		reservedDollars: 0,
		limitDollars: SCAN_BUDGET_USD,
		stageCosts: emptyStageCosts(),
		maxScoredResources: MAX_SCORED_RESOURCES_PER_SCAN,
		fetchCounts: emptyFetchCounts(),
		modelCallWaitDeadlineAt: null,
	}
}

/**
 * The budget a retried stage continues from. The counters come from the checkpoint budget that the last attempt heartbeated,
 * and the limits from a fresh budget. Limits are read from the environment, and a checkpointed one would be stale.
 * A checkpoint that is missing or malformed falls back to the budget the stage was passed.
 * Either way the budget starts with no open reservation, since the Resources that held one died with the last attempt.
 */
export function toResumedBudget(checkpointBudget: unknown, passedBudget: Budget): Budget {
	// a stage on its first attempt has no checkpoint, and one that cannot be read is not worth resuming from.
	// a budget passed from before reservations existed has no reserved dollars either
	if (!isBudgetCheckpoint(checkpointBudget)) {
		return { ...passedBudget, reservedDollars: 0, modelCallWaitDeadlineAt: null }
	}

	// the limits come from a fresh budget, not the checkpoint
	const { limitDollars, maxScoredResources } = newBudget()
	return {
		spentDollars: checkpointBudget.spentDollars,
		reservedDollars: 0,
		limitDollars,
		stageCosts: checkpointBudget.stageCosts,
		maxScoredResources,
		fetchCounts: checkpointBudget.fetchCounts,
		modelCallWaitDeadlineAt: null,
	}
}

/**
 * The budget a heartbeat checkpoints: the settled spend and counts, without the dollars that running Resources
 * reserved or the attempt's wait deadline.
 */
export function toCheckpointBudget({
	reservedDollars: _reservedDollars,
	modelCallWaitDeadlineAt: _modelCallWaitDeadlineAt,
	...checkpointBudget
}: Budget): CheckpointBudget {
	return checkpointBudget
}

// whether a checkpoint budget includes every counter a resumed budget reads
function isBudgetCheckpoint(checkpoint: unknown): checkpoint is CheckpointBudget {
	const checkpointBudget = checkpoint as CheckpointBudget | null
	return (
		typeof checkpointBudget?.spentDollars === "number" &&
		hasNumericFields(checkpointBudget.stageCosts, emptyStageCosts()) &&
		hasNumericFields(checkpointBudget.fetchCounts, emptyFetchCounts())
	)
}

// whether the value includes a number for every field that the template names
function hasNumericFields(value: unknown, template: Record<string, number>): boolean {
	const record = value as Record<string, unknown> | null
	return (
		typeof record === "object" &&
		record !== null &&
		Object.keys(template).every((field) => typeof record[field] === "number")
	)
}

/**
 * Add a stage's estimated dollars to both its bucket and the running total.
 */
export function charge(budget: Budget, stage: keyof StageCosts, dollars: number): void {
	budget.stageCosts[stage] += dollars
	budget.spentDollars += dollars
}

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

// the tokens of the chat calls that the Security chat alias served, and what they cost at its prices
export type SecurityChatSpend = { totalTokens: number; costDollars: number }

/**
 * Returns what a chat call spent at the Security chat alias's prices, or undefined for a call with no Security chat
 * prices, whose tokens cost the chat rate.
 */
export function toSecurityChatSpend(
	usage: LanguageModelUsage,
	securityChatPrices: ModelTokenPrices | null,
): SecurityChatSpend | undefined {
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
	// a call with no Security chat prices costs the chat rate
	if (!securityChatPrices) {
		return tokenCost(inputTokens + outputTokens, CHAT_COST_PER_MILLION_TOKENS)
	}

	// the input at its higher price and the output at its own, at the prices the input's size pays
	const callPrices = toCallTokenPrices(securityChatPrices, inputTokens)
	const inputCostPerToken = Math.max(callPrices.inputCostPerToken, callPrices.cacheCreationInputTokenCost)
	return inputTokens * inputCostPerToken + outputTokens * callPrices.outputCostPerToken
}

/**
 * Whether paid tasks may still run because the Scan is under its spend limit and the user has not stopped it.
 */
export function canSpend(budget: Budget, stopSignal?: AbortSignal): boolean {
	return !stopSignal?.aborted && budget.spentDollars < budget.limitDollars
}

/**
 * Whether a Resource may still be scored because the Scan is under both its dollar and scored-resource limits,
 * the review attempt has not reached its model call wait deadline, and the user has not stopped it. A stop or a
 * passed deadline is treated the same as a limit reached, so the Resources left over are deferred instead of thrown away.
 */
export function canScoreResource(budget: Budget, stopSignal?: AbortSignal): boolean {
	// a stopped Scan, or a review attempt past its wait deadline, starts no new Resource
	const isPastWaitDeadline = budget.modelCallWaitDeadlineAt !== null && Date.now() >= budget.modelCallWaitDeadlineAt
	if (stopSignal?.aborted || isPastWaitDeadline) {
		return false
	}
	return budget.spentDollars < budget.limitDollars && scoredResourcesCount(budget) < budget.maxScoredResources
}

/**
 * Reserves a paid task's largest cost inside the Scan's budget and returns true while the spent and reserved dollars
 * are below the Scan's limit, even if the task's largest cost would take the Scan past it, and returns false otherwise.
 * Parallel tasks each reserve before they start, so together they pass the limit by at most one task's largest cost.
 */
export function reserveScanSpend(budget: Budget, maxDollars: number): boolean {
	if (budget.spentDollars + budget.reservedDollars >= budget.limitDollars) {
		return false
	}
	budget.reservedDollars += maxDollars
	return true
}

/**
 * Releases a paid task's reservation once the task ends. What the task spent was already charged to its stage as it
 * ran.
 */
export function releaseScanSpend(budget: Budget, maxDollars: number): void {
	budget.reservedDollars = Math.max(0, budget.reservedDollars - maxDollars)
}

// how many Resources the Scan has scored so far
function scoredResourcesCount(budget: Budget): number {
	return budget.fetchCounts.reusedCount + budget.fetchCounts.revalidatedCount + budget.fetchCounts.fetchedCount
}

/**
 * The count field that a fetch outcome increments
 */
export function toFetchCountField(fetchOutcome: FetchOutcome): keyof FetchOutcomeCounts {
	// each outcome has exactly one count, so a new outcome fails to compile until its count exists
	const countKeys: Record<FetchOutcome, keyof FetchOutcomeCounts> = {
		reused: "reusedCount",
		revalidated: "revalidatedCount",
		fetched: "fetchedCount",
	}
	return countKeys[fetchOutcome]
}

// a per-stage breakdown starting at zero, which each stage adds its own spend to
function emptyStageCosts(): StageCosts {
	return { ingestion: 0, embedding: 0, fetch: 0, scoringCheap: 0, scoringPremium: 0 }
}

// fetch counts starting at zero, which each fetch adds its own outcome to
function emptyFetchCounts(): FetchOutcomeCounts {
	return { reusedCount: 0, revalidatedCount: 0, fetchedCount: 0 }
}
