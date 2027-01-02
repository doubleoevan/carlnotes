// each sender's scoring call writes a page-only explanation and their private annotation

import {
	loadPersonalSourceScore,
	type PersonalSourceScoreKey,
	savePersonalSourceScore,
} from "@carlnotes/db/personalSourceScores"
import type { PersonalSourcesReviewContext } from "@carlnotes/db/personalSourcesContext"
import { runModelCall } from "@carlnotes/models/modelCallRetry"
import { LOW_REASONING_PROVIDER_OPTIONS, SCORE_OUTPUT_TOKENS } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { toTopicMemoryPromptTemplate } from "@carlnotes/models/prompts/topicMemoryBackground"
import { toStablePromptIdentity, toUntrustedPromptText, writePrompt } from "@carlnotes/models/prompts/write"
import { type Budget, charge, chargeScoringFailure } from "@carlnotes/models/scanBudget"
import { personalScoreModelName, writingCost, writingModel } from "@carlnotes/models/writingModels"
import { toAuthSecretSignature } from "@carlnotes/server/hmac"
import { generateText, Output } from "ai"
import { z } from "zod"
import { assertPersonalSourcesReviewCurrent, PersonalSourcesReviewError } from "./reviewContext"

// public output can select page text, but cannot introduce model-written private facts
const personalScoreSchema = z.object({
	score: z.number().min(0).max(1),
	isUnsafe: z.boolean(),
	publicEvidence: z.array(z.number().int().min(1)).max(3),
	annotation: z.string().min(1).max(1600).nullable(),
})

// what one sender's scoring returns: the score, the safety judgment, the public page excerpts, and the annotations
export type PersonalSourceScore = {
	score: number
	isUnsafe: boolean
	relevanceExplanation: string
	annotations: { userId: string; text: string }[]
}

// the page, the Topic's context, each sender's private context, the Scan's Budget, and the owner's key
type ScorePersonalSourceResourceOptions = {
	resourceId?: string
	resourceContent: string
	topicContext: string
	topicMemoryPrompt?: string
	personalSources: PersonalSourcesReviewContext[]
	budget: Budget
	litellmApiKey: string
}

/**
 * Writes both layers together for each sender without placing other senders in the same model input.
 */
export async function scorePersonalSourceResource(
	options: ScorePersonalSourceResourceOptions,
): Promise<PersonalSourceScore> {
	// the enclosing Resource reservation covers every sender before any paid call starts
	const content = toUntrustedPromptText(options.resourceContent.slice(0, 8000))
	let result: PersonalSourceScore = { score: 0, isUnsafe: false, relevanceExplanation: "", annotations: [] }
	for (const personalSource of options.personalSources) {
		// write this sender's prompt
		const scorePrompt = await buildPersonalSourceScorePrompt({
			resourceContent: content,
			topicContext: options.topicContext,
			topicMemoryPrompt: options.topicMemoryPrompt,
			personalSource,
		})

		// Resume only a validated score with the same private and public inputs.
		const personalScoreKey = options.resourceId
			? toPersonalSourceScoreKey(options, personalSource, options.resourceId, scorePrompt.template)
			: undefined
		const scored = await scoreSender(options, personalSource, content, scorePrompt.prompt, personalScoreKey)
		if (scored.isUnsafe) {
			return scored
		}

		// keep the best score's explanation and every sender's annotation
		result = {
			...(scored.score > result.score || !result.relevanceExplanation ? scored : result),
			annotations: [...result.annotations, ...scored.annotations],
		}
	}
	return result
}

// Exclude the current day and random fence IDs from the stable input.
function toPersonalSourceScoreKey(
	options: ScorePersonalSourceResourceOptions,
	sender: PersonalSourcesReviewContext,
	resourceId: string,
	template: string,
): PersonalSourceScoreKey {
	const { topicId, userId, revision } = sender
	const inputHash = toAuthSecretSignature({
		purpose: "private review scores",
		encoding: "hex",
		value: JSON.stringify([
			"private-score",
			topicId,
			resourceId,
			userId,
			revision,
			sender.text,
			options.resourceContent,
			options.topicContext,
			toStablePromptIdentity(options.topicMemoryPrompt ?? ""),
			template,
			personalScoreModelName(),
		]),
	})
	return { topicId, userId, revision, resourceId, inputHash }
}

async function scoreSender(
	options: ScorePersonalSourceResourceOptions,
	personalSource: PersonalSourcesReviewContext,
	content: string,
	prompt: string,
	personalScoreKey?: PersonalSourceScoreKey,
): Promise<PersonalSourceScore> {
	// Revalidate access and reconstruct public excerpts on a hit without charging twice.
	const cachedPersonalScore = personalScoreKey ? await loadPersonalSourceScore(personalScoreKey) : null
	if (cachedPersonalScore) {
		await assertPersonalSourcesReviewCurrent([personalSource])
		return validatePersonalSourceScore({
			output: personalScoreSchema.parse(cachedPersonalScore),
			resourceContent: content,
			personalSource,
		})
	}
	// a failed attempt that returned usage is charged, and a rate limit waits and tries again, logging no private text.
	// each attempt sends the private prompt only while the sender's context is still current
	const generated = await runModelCall({
		runAttempt: async () => {
			await assertPersonalSourcesReviewCurrent([personalSource])
			return generateText({
				model: writingModel("personalScore", options.litellmApiKey),
				prompt,
				output: Output.object({ schema: personalScoreSchema }),
				maxOutputTokens: SCORE_OUTPUT_TOKENS,
				maxRetries: 0,
				providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
				...PRIVATE_MODEL_OPTIONS,
			}).catch((error: unknown) =>
				chargeScoringFailure(options.budget, "scoringPremium", error, (usage) => writingCost("personalScore", usage)),
			)
		},
		waitDeadlineAt: options.budget.modelCallWaitDeadlineAt,
		label: "scoringPremium",
		isPrivate: true,
	})

	// account for paid output before reading a structured result that may be missing
	charge(options.budget, "scoringPremium", writingCost("personalScore", generated.usage))
	if (generated.finishReason === "length") {
		throw new PersonalSourcesReviewError("model_output_truncated")
	}

	// validate the output while the private context is still current, and stop at an unsafe page
	await assertPersonalSourcesReviewCurrent([personalSource])
	const scored = validatePersonalSourceScore({ output: generated.output, resourceContent: content, personalSource })

	// Keep each successful sender before the next paid call starts.
	if (personalScoreKey && !(await savePersonalSourceScore(personalScoreKey, generated.output))) {
		throw new PersonalSourcesReviewError("context_changed")
	}
	return scored
}

/**
 * Builds bounded, separately fenced page, Topic, and single-sender inputs.
 */
export async function buildPersonalSourceScorePrompt({
	resourceContent,
	topicContext,
	topicMemoryPrompt,
	personalSource,
}: {
	resourceContent: string
	topicContext: string
	topicMemoryPrompt?: string
	personalSource: PersonalSourcesReviewContext
}): Promise<BuiltPrompt & { template: string }> {
	// number the page passages and bound each input
	const [{ template, name, registryPrompt }, currentDayBlock] = await Promise.all([
		fetchPromptTemplate("score-personal-source-resource"),
		loadCurrentDayContext(),
	])
	const prompt = writePrompt(
		toTopicMemoryPromptTemplate(template, topicMemoryPrompt ?? ""),
		{
			resourceContent: toPagePassages(resourceContent)
				.map((text, index) => `[${index + 1}] ${text}`)
				.join("\n\n"),
			topicContext: topicContext.slice(0, 8000),
			personalSources: personalSource.text.slice(0, 8000),
		},
		{ currentDayBlock, topicMemoryBlock: topicMemoryPrompt ?? "" },
	)
	return { prompt, name, registryPrompt, template }
}

/**
 * Builds the public explanation exclusively from contiguous page excerpts and binds the annotation outside the model.
 */
export function validatePersonalSourceScore({
	output,
	resourceContent,
	personalSource,
}: {
	output: z.infer<typeof personalScoreSchema>
	resourceContent: string
	personalSource: PersonalSourcesReviewContext
}): PersonalSourceScore {
	if (output.isUnsafe) {
		return { score: output.score, isUnsafe: true, relevanceExplanation: "", annotations: [] }
	}

	// construct public text from server-owned page passages, never model-written prose
	const passages = toPagePassages(resourceContent)
	const passageNumbers = [...new Set(output.publicEvidence)]
	if (passageNumbers.length === 0) {
		return { score: 0, isUnsafe: false, relevanceExplanation: "", annotations: [] }
	}
	if (passageNumbers.some((number) => !Number.isInteger(number) || number < 1 || number > passages.length)) {
		throw new PersonalSourcesReviewError("public_evidence")
	}

	// join the chosen passages, and bind the annotation to its sender
	return {
		score: output.score,
		isUnsafe: false,
		relevanceExplanation: passageNumbers.map((number) => passages[number - 1]).join("\n\n"),
		annotations: output.annotation ? [{ userId: personalSource.userId, text: output.annotation }] : [],
	}
}

// keep readable paragraphs and split oversized ones at a word boundary
function toPagePassages(resourceContent: string): string[] {
	// split the bounded page into paragraphs
	const paragraphs = toUntrustedPromptText(resourceContent.slice(0, 8000)).split(/\n\s*\n/)
	const passages: string[] = []
	for (const paragraph of paragraphs) {
		// cut a long paragraph at the last word before the passage limit
		let remainingText = paragraph.trim()
		while (remainingText.length > 1200) {
			const wordEnd = remainingText.lastIndexOf(" ", 1200)
			const splitAt = wordEnd >= 20 ? wordEnd : 1200
			passages.push(remainingText.slice(0, splitAt).trim())
			remainingText = remainingText.slice(splitAt).trim()
		}

		// keep the rest if it is long enough to read
		if (remainingText.length >= 20) {
			passages.push(remainingText)
		}
	}
	return passages
}
