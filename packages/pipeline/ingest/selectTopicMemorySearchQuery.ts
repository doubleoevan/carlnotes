import { CHEAP_COST_PER_MILLION_TOKENS, tokenCost } from "@carlnotes/models/budget"
import { cheapModel } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { generateText, NoObjectGeneratedError, Output } from "ai"
import { z } from "zod"
import {
	loadTopicMemoryRatingNotes,
	loadTopicMemorySearchFindings,
	toTopicMemorySearchQueries,
} from "../topicMemorySearch"

const TOPIC_MEMORY_SEARCH_TIMEOUT_MS = 12_000

type TopicMemoryRatingNote = Awaited<ReturnType<typeof loadTopicMemoryRatingNotes>>[number]

/**
 * Keeps the notes and the numbered choices inside the selector's private prompt.
 */
export async function buildTopicMemorySearchPrompt(
	topicContext: string,
	publicQueryOptions: string[],
	ratingNotes: TopicMemoryRatingNote[],
): Promise<BuiltPrompt> {
	// number only the source-backed searches and fence the private feedback separately
	const {
		template: searchTemplate,
		name: promptName,
		registryPrompt,
	} = await fetchPromptTemplate("select-topic-memory-search")
	const numberedPublicQueries = publicQueryOptions.map((publicQuery, queryIndex) => ({
		number: queryIndex + 1,
		query: publicQuery,
	}))
	return {
		name: promptName,
		registryPrompt,
		prompt: writePrompt(searchTemplate, {
			topic: topicContext.slice(0, 2000),
			options: JSON.stringify(numberedPublicQueries),
			feedback: JSON.stringify(ratingNotes),
		}),
	}
}

type TopicMemorySearchOptions = {
	topicId: string
	scanId: string
	queries: string[]
	topic: string
	litellmApiKey?: string
}

/**
 * Falls back to the default searches when no public lead qualifies or selection fails.
 */
export async function selectTopicMemorySearchQuery({
	topicId,
	scanId,
	queries: defaultSearchQueries,
	topic: topicContext,
	litellmApiKey,
}: TopicMemorySearchOptions): Promise<{ query?: string; costDollars: number }> {
	try {
		// Avoid reading private notes or billing the owner until a distinct source-backed lead exists.
		const citedFindings = await loadTopicMemorySearchFindings(topicId, scanId)
		const publicQueryOptions = toTopicMemorySearchQueries(defaultSearchQueries, citedFindings)
		if (!publicQueryOptions.length) {
			return { costDollars: 0 }
		}
		// keep the first trusted lead when nobody has left feedback
		const ratingNotes = await loadTopicMemoryRatingNotes(topicId)
		if (!ratingNotes.length) {
			return { query: publicQueryOptions[0], costDollars: 0 }
		}

		return await chooseTopicMemorySearchQuery(topicContext, publicQueryOptions, ratingNotes, litellmApiKey)
	} catch (selectionError) {
		// record only the Scan identifiers because a provider error may contain the prompt
		reportError(new Error("Could not select a topic memory search query"), "ingest", { topicId, scanId })
		const billedTokens = NoObjectGeneratedError.isInstance(selectionError) ? selectionError.usage?.totalTokens : 0
		return { costDollars: tokenCost(billedTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS) }
	}
}

/**
 * Selects only a supplied public query, without exposing feedback to the search engine.
 */
export async function chooseTopicMemorySearchQuery(
	topicContext: string,
	publicQueryOptions: string[],
	ratingNotes: TopicMemoryRatingNote[],
	litellmApiKey?: string,
): Promise<{ query: string | undefined; costDollars: number }> {
	// allow a note to select or veto a public query without sending model text to the search engine
	const querySelectionPrompt = await buildTopicMemorySearchPrompt(topicContext, publicQueryOptions, ratingNotes)
	const searchChoiceSchema = z.object({
		support: z.enum(["request", "upRating", "none"]),
		number: z.number().int().min(0).max(publicQueryOptions.length),
	})
	// ask for the type of support before the choice so a veto can stand alone
	const publicQuerySelection = await generateText({
		model: cheapModel(litellmApiKey),
		prompt: querySelectionPrompt.prompt,
		temperature: 0,
		output: Output.object({ schema: searchChoiceSchema }),
		maxRetries: 0,
		maxOutputTokens: 160,
		abortSignal: AbortSignal.timeout(TOPIC_MEMORY_SEARCH_TIMEOUT_MS),
		...PRIVATE_MODEL_OPTIONS,
	})
	// count the selection cost even when the model vetoes every choice
	const costDollars = tokenCost(publicQuerySelection.usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS)
	const { support: publicQuerySupport, number: publicQueryNumber } = publicQuerySelection.output
	const hasPublicQuerySupport =
		publicQuerySupport === "request" ||
		(publicQuerySupport === "upRating" && ratingNotes.some((ratingNote) => ratingNote.rating === "up"))
	// reject invalid choices even if the provider bypasses schema validation
	if (
		!hasPublicQuerySupport ||
		!Number.isSafeInteger(publicQueryNumber) ||
		publicQueryNumber < 1 ||
		publicQueryNumber > publicQueryOptions.length
	) {
		return { query: undefined, costDollars }
	}
	// return the exact public string without including any model text
	return { query: publicQueryOptions[publicQueryNumber - 1], costDollars }
}
