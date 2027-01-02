// Score a Finding or check the safety of a shared link.

import { db } from "@carlnotes/db"
import type { PersonalSourcesReviewContext } from "@carlnotes/db/personalSourcesContext"
import { resources } from "@carlnotes/db/schema/scans"
import { premiumModelCost } from "@carlnotes/models/budget"
import { IncompleteModelOutputError, runModelCall } from "@carlnotes/models/modelCallRetry"
import { cheapModel, LOW_REASONING_PROVIDER_OPTIONS, SCORE_OUTPUT_TOKENS } from "@carlnotes/models/models"
import { throwPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
// the prompt loader fetches the registry version first, falling back to the bundled markdown
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { toTopicMemoryPromptTemplate } from "@carlnotes/models/prompts/topicMemoryBackground"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { type Budget, canSpend, charge, chargeScoringFailure } from "@carlnotes/models/scanBudget"
import { writingModel } from "@carlnotes/models/writingModels"
import { generateText, Output } from "ai"
import { and, eq, ne } from "drizzle-orm"
import { z } from "zod"
import { type PersonalSourceScore, scorePersonalSourceResource } from "../personalSources/scoreResource"
import { clampScore } from "./scorePolicy"

// the text limit that bounds scoring tokens and spend
export const MAX_SCORE_CHARS = 8000

// the score prompt's largest input beside the content, in characters: the template and the topic's score context,
// and the largest output one score writes in tokens, a score and its relevance explanation
const MAX_SCORE_TOPIC_CONTEXT_CHARS = 32_000
export const MAX_SCORE_PROMPT_CHARS = 48_000
export const MAX_SCORE_OUTPUT_TOKENS = SCORE_OUTPUT_TOKENS

// a maker can write long notes and name what breaks near their end
// these notes get most of the room that the topic's context has for other pages
const MAX_MAJOR_RELEASE_NOTES_CHARS = 30_000
const MAX_MAJOR_RELEASE_TOPIC_CONTEXT_CHARS = 8000

// Require an explicit safety verdict before clearing a stored mark.
const safetySchema = z.object({ score: z.number(), isUnsafe: z.boolean() })
const findingSchema = z.object({ score: z.number(), relevanceExplanation: z.string(), isUnsafe: z.boolean() })

export type ScoredResource = {
	score: number
	relevanceExplanation: string
	isUnsafe: boolean
	annotations?: PersonalSourceScore["annotations"]
}

/** Score every ordinary page once. Keep private annotations with the sender who supplied them. */
export async function scoreResource(
	resourceContent: string,
	topicContext: string,
	budget: Budget,
	litellmApiKey?: string,
	personalSources?: PersonalSourcesReviewContext[],
	topicMemoryPrompt?: string,
	majorReleasePrompt?: string,
	resourceId?: string,
): Promise<ScoredResource> {
	if (personalSources?.length) {
		if (!litellmApiKey) {
			throw new Error("Private review requires the Topic Scan billing key")
		}
		return scorePersonalSourceResource({
			resourceId,
			resourceContent,
			topicContext,
			budget,
			litellmApiKey,
			personalSources,
			topicMemoryPrompt,
		})
	}
	// Keep a single prompt and billing key across retries.
	const { prompt } = await buildScorePrompt(resourceContent, topicContext, topicMemoryPrompt, majorReleasePrompt)
	const model = writingModel("finding", litellmApiKey)
	let retriedNote = false
	return runModelCall({
		label: "scoringPremium",
		isPrivate: true,
		waitDeadlineAt: budget.modelCallWaitDeadlineAt,
		runAttempt: async () => {
			// Charge every response, including a schema error or an empty safe note.
			const response = await generateText({
				model,
				prompt,
				maxRetries: 0,
				maxOutputTokens: MAX_SCORE_OUTPUT_TOKENS,
				output: Output.object({ schema: findingSchema }),
				providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
				...PRIVATE_MODEL_OPTIONS,
			}).catch((error: unknown) => chargeScoringFailure(budget, "scoringPremium", error))
			charge(budget, "scoringPremium", premiumModelCost(response.usage))
			const { score, isUnsafe, relevanceExplanation } = response.output
			// A safe Finding needs a note even below the old ranking cutoff.
			if (!isUnsafe && !relevanceExplanation.trim()) {
				if (retriedNote || !canSpend(budget)) {
					throw new Error("Missing Finding note")
				}
				retriedNote = true
				throw new IncompleteModelOutputError("Missing Finding note")
			}
			return { score: clampScore(score), isUnsafe, relevanceExplanation: isUnsafe ? "" : relevanceExplanation.trim() }
		},
	}).catch(throwPrivateModelError)
}

type JudgeResourceSafetyOptions = {
	resourceId: string
	resourceContent: string
	topicContext: string
	litellmApiKey?: string
	signal?: AbortSignal
}

/** Check a shared link without charging for a Finding. Leave the previous mark intact on failure. */
export async function judgeResourceSafety({
	resourceId,
	resourceContent,
	topicContext,
	litellmApiKey,
	signal,
}: JudgeResourceSafetyOptions): Promise<boolean> {
	const { prompt } = await buildLinkSafetyPrompt(resourceContent, topicContext)
	const model = cheapModel(litellmApiKey)
	const response = await runModelCall({
		label: "scoringCheap",
		signal,
		waitDeadlineAt: null,
		isPrivate: true,
		runAttempt: () =>
			generateText({
				model,
				prompt,
				abortSignal: signal,
				maxRetries: 0,
				maxOutputTokens: MAX_SCORE_OUTPUT_TOKENS,
				output: Output.object({ schema: safetySchema }),
				...PRIVATE_MODEL_OPTIONS,
			}),
	}).catch(throwPrivateModelError)
	// Write only a completed decision, including a reversal of an earlier flag.
	const { isUnsafe } = response.output
	await markResourceSafety(resourceId, isUnsafe)
	return isUnsafe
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
 * Build the prompt for a complete Finding, including the Topic's relevant Memories. A page about a new major version
 * gets the rules for its shorter note too.
 */
export function buildScorePrompt(
	resourceContent: string,
	topicContext: string,
	topicMemoryPrompt?: string,
	majorReleasePrompt?: string,
): Promise<BuiltPrompt> {
	return buildPagePrompt({
		promptName: "summarize-resource",
		resourceContent,
		topicContext,
		topicMemoryPrompt,
		majorReleasePrompt,
	})
}

/** Use the link check without adding Finding instructions or Memories. */
export function buildLinkSafetyPrompt(resourceContent: string, topicContext: string): Promise<BuiltPrompt> {
	return buildPagePrompt({ promptName: "judge-resource-safety", resourceContent, topicContext })
}

type BuildPagePromptOptions = {
	promptName: "summarize-resource" | "judge-resource-safety"
	resourceContent: string
	topicContext: string
	topicMemoryPrompt?: string
	majorReleasePrompt?: string
}

async function buildPagePrompt({
	promptName,
	resourceContent,
	topicContext,
	topicMemoryPrompt = "",
	majorReleasePrompt = "",
}: BuildPagePromptOptions): Promise<BuiltPrompt> {
	const [{ template, name, registryPrompt }, currentDayBlock] = await Promise.all([
		fetchPromptTemplate(promptName),
		loadCurrentDayContext(),
	])

	// Limit both inputs before adding the trusted date, the Memory context and the rules for a major version.
	const prompt = writePrompt(
		toTopicMemoryPromptTemplate(template, topicMemoryPrompt),
		{
			topicContext: topicContext.slice(
				0,
				majorReleasePrompt ? MAX_MAJOR_RELEASE_TOPIC_CONTEXT_CHARS : MAX_SCORE_TOPIC_CONTEXT_CHARS,
			),
			resourceContent: resourceContent.slice(0, majorReleasePrompt ? MAX_MAJOR_RELEASE_NOTES_CHARS : MAX_SCORE_CHARS),
		},
		{
			currentDayBlock,
			topicMemoryBlock: topicMemoryPrompt,
			majorReleaseBlock: majorReleasePrompt && `\n\n${majorReleasePrompt}`,
		},
	)
	if (prompt.length > MAX_SCORE_PROMPT_CHARS) {
		throw new Error("Scoring prompt exceeds its reserved input limit")
	}
	return { prompt, name, registryPrompt }
}
