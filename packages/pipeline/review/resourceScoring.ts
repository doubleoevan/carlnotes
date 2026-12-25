// the scoring calls: a Resource's content scored by the cheap model and, if it earns it, the premium model, a page's
// safety judgment alone, the score prompt, and the unsafe mark a judgment records

import { db } from "@carlnotes/db"
import type { PersonalSourcesReviewContext } from "@carlnotes/db/personalSourcesContext"
import { resources } from "@carlnotes/db/schema/scans"
import { CHEAP_COST_PER_MILLION_TOKENS, premiumModelCost, tokenCost } from "@carlnotes/models/budget"
import { runModelCall } from "@carlnotes/models/modelCallRetry"
import { cheapModel, LOW_REASONING_PROVIDER_OPTIONS, SCORE_OUTPUT_TOKENS, scoreModel } from "@carlnotes/models/models"
import { throwPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
// the prompt loader fetches the registry version first, falling back to the bundled markdown
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { toTopicMemoryPromptTemplate } from "@carlnotes/models/prompts/topicMemoryBackground"
import { filterPremiumPrompt, writePrompt } from "@carlnotes/models/prompts/write"
import { type Budget, canSpend, charge, chargeScoringFailure, newBudget } from "@carlnotes/models/scanBudget"
import { generateText, type LanguageModel, Output } from "ai"
import { and, eq, ne } from "drizzle-orm"
import { z } from "zod"
import { type PersonalSourceScore, scorePersonalSourceResource } from "../personalSources/scoreResource"
import { clampScore, isPromoted } from "./scorePolicy"

// the text limit that bounds scoring tokens and spend
export const MAX_SCORE_CHARS = 8000

// the score prompt's largest input beside the content, in characters: the template and the topic's score context,
// and the largest output one score writes in tokens, a score and its relevance explanation
const MAX_SCORE_TOPIC_CONTEXT_CHARS = 32_000
export const MAX_SCORE_PROMPT_CHARS = 48_000
export const MAX_SCORE_OUTPUT_TOKENS = SCORE_OUTPUT_TOKENS

// the model's structured output. a missing safety judgment reads as safe
const scoreSchema = z.object({
	score: z.number(),
	relevanceExplanation: z.string().optional(),
	isUnsafe: z.boolean().optional(),
})

// what one scoring tier returns: the clamped score, the relevance explanation, and whether the content is unsafe
export type ScoredResource = {
	score: number
	relevanceExplanation: string
	isUnsafe: boolean
	annotations?: PersonalSourceScore["annotations"]
}

// a scoring tier holds its model, its cost bucket and rate, and whether it writes the relevance explanation
type ScoreTier = {
	model: LanguageModel
	stage: "scoringCheap" | "scoringPremium"
	shouldWriteRelevanceExplanation: boolean
	signal?: AbortSignal
}

/**
 * Scores a Resource's content with the cheap model first, and promotes only the best to the premium model for the final
 * score and relevance explanation.
 */
export async function scoreResource(
	resourceContent: string,
	topicContext: string,
	budget: Budget,
	litellmApiKey?: string,
	personalSources?: PersonalSourcesReviewContext[],
	topicMemoryPrompt?: string,
): Promise<ScoredResource> {
	if (personalSources?.length) {
		if (!litellmApiKey) {
			throw new Error("Private review requires the Topic Scan billing key")
		}
		return scorePersonalSourceResource({
			resourceContent,
			topicContext,
			budget,
			litellmApiKey,
			personalSources,
			topicMemoryPrompt,
		})
	}
	// the cheap model scores everything fetched first
	const cheapOutcome = await scoreResourceContent(
		toCheapScoreTier(litellmApiKey),
		resourceContent,
		topicContext,
		budget,
		topicMemoryPrompt,
	)

	// unsafe content ends here, and only Resources with a high enough cheap model score earn a premium model re-score
	// and only while the Scan can spend
	if (cheapOutcome.isUnsafe || !isPromoted(cheapOutcome.score) || !canSpend(budget)) {
		return cheapOutcome
	}

	// the premium model writes the final score and adds the relevance explanation
	const premiumTier: ScoreTier = {
		model: scoreModel(litellmApiKey),
		stage: "scoringPremium",
		// the relevance explanation comes only from this tier
		shouldWriteRelevanceExplanation: true,
	}
	return scoreResourceContent(premiumTier, resourceContent, topicContext, budget, topicMemoryPrompt)
}

// what a safety judgment reads: the Resource, its content, the Topic's context text, the key that pays, and the signal
// that ends the call
type JudgeResourceSafetyOptions = {
	resourceId: string
	resourceContent: string
	topicContext: string
	litellmApiKey?: string
	signal?: AbortSignal
}

/**
 * Judges a page's content with the cheap tier's scoring call alone, billed to the given key, and records on its
 * Resource whether it is unsafe. The score is discarded. Returns whether the content is unsafe.
 */
export async function judgeResourceSafety({
	resourceId,
	resourceContent,
	topicContext,
	litellmApiKey,
	signal,
}: JudgeResourceSafetyOptions): Promise<boolean> {
	const { isUnsafe } = await scoreResourceContent(
		{ ...toCheapScoreTier(litellmApiKey), signal },
		resourceContent,
		topicContext,
		newBudget(),
	)
	await markResourceSafety(resourceId, isUnsafe)
	return isUnsafe
}

// the cheap tier, which scores everything fetched and writes no relevance explanation
function toCheapScoreTier(litellmApiKey?: string): ScoreTier {
	return { model: cheapModel(litellmApiKey), stage: "scoringCheap", shouldWriteRelevanceExplanation: false }
}

// a scoring call through LiteLLM structured output, adding its estimated cost to the budget
async function scoreResourceContent(
	scoreTier: ScoreTier,
	resourceContent: string,
	topicContext: string,
	budget: Budget,
	topicMemoryPrompt?: string,
): Promise<ScoredResource> {
	// fetch and write the score prompt
	const scorePrompt = await buildScorePrompt(
		resourceContent,
		topicContext,
		scoreTier.shouldWriteRelevanceExplanation,
		topicMemoryPrompt,
	)

	// structured output forces a numeric score. the relevance explanation is only asked for on the premium tier.
	// a failed attempt that returned usage is charged, and a rate limit waits and tries again
	const scoreCallResult = await runModelCall({
		runAttempt: () =>
			generateText({
				model: scoreTier.model,
				maxOutputTokens: MAX_SCORE_OUTPUT_TOKENS,
				maxRetries: 0,
				...(scoreTier.stage === "scoringPremium" ? { providerOptions: LOW_REASONING_PROVIDER_OPTIONS } : {}),
				output: Output.object({ schema: scoreSchema }),
				prompt: scorePrompt.prompt,
				abortSignal: scoreTier.signal,
				...PRIVATE_MODEL_OPTIONS,
			}).catch((error: unknown) => chargeScoringFailure(budget, scoreTier.stage, error)),
		isPrivate: true,
		signal: scoreTier.signal,
		waitDeadlineAt: budget.modelCallWaitDeadlineAt,
		label: scoreTier.stage,
	}).catch(throwPrivateModelError)

	// track the estimated cost, then return the clamped score, the relevance explanation the cheap model leaves, and
	// the safety judgment
	charge(
		budget,
		scoreTier.stage,
		scoreTier.stage === "scoringPremium"
			? premiumModelCost(scoreCallResult.usage)
			: tokenCost(scoreCallResult.usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS),
	)
	const output = scoreCallResult.output
	return {
		score: clampScore(output.score),
		relevanceExplanation: output.relevanceExplanation ?? "",
		isUnsafe: output.isUnsafe ?? false,
	}
}

/**
 * Records whether a Resource's content was judged unsafe, so a safe score clears an earlier mark. A row that already
 * holds the judgment is not written again.
 */
export async function markResourceSafety(resourceId: string, isUnsafe: boolean): Promise<void> {
	await db
		.update(resources)
		.set({ isUnsafe })
		.where(and(eq(resources.id, resourceId), ne(resources.isUnsafe, isUnsafe)))
}

/**
 * Builds the scoring prompt from summarize-resource.md. The relevance explanation is only requested from the premium
 * tier model.
 */
export async function buildScorePrompt(
	resourceContent: string,
	topicContext: string,
	shouldWriteRelevanceExplanation: boolean,
	topicMemoryPrompt?: string,
): Promise<BuiltPrompt> {
	// fetch the registry version first
	const [{ template, name, registryPrompt }, currentDayBlock] = await Promise.all([
		fetchPromptTemplate("summarize-resource"),
		loadCurrentDayContext(),
	])

	// the cheap tier drops the premium-tier wording, then the content is limited to bound tokens and spend
	const scoreTemplate = shouldWriteRelevanceExplanation ? template : filterPremiumPrompt(template)
	const prompt = writePrompt(
		toTopicMemoryPromptTemplate(scoreTemplate, topicMemoryPrompt ?? ""),
		{
			topicContext: topicContext.slice(0, MAX_SCORE_TOPIC_CONTEXT_CHARS),
			resourceContent: resourceContent.slice(0, MAX_SCORE_CHARS),
		},
		{ currentDayBlock, topicMemoryBlock: topicMemoryPrompt ?? "" },
	)
	if (prompt.length > MAX_SCORE_PROMPT_CHARS) {
		throw new Error("Scoring prompt exceeds its reserved input limit")
	}
	return { prompt, name, registryPrompt }
}
