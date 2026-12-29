// a published Topic Post's summary for its info popup and its page's description: a written Topic Post's from its title
// and text, and a link Topic Post's, checked against its page's text, from its Topic, its page, and its note

import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { toHtmlText, toOneLineText } from "@carlnotes/contracts/text"
import { TOPIC_POST_SUMMARY_MAX_CHARS } from "@carlnotes/contracts/topicPosts"
import { CHEAP_COST_PER_MILLION_TOKENS, premiumModelCost, tokenCost } from "@carlnotes/models/budget"
import { cheapModel, scoreModel } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, Output } from "ai"
import { z } from "zod"
import { findRepeatedPageText, type PageTextIndex, toPageTextIndex } from "./pageTextRuns"

// how much of a Topic Post's text, or of a link Topic Post's page, one summary reads, which bounds what the call can
// cost
const MAX_SUMMARY_TOPIC_POST_CHARS = 12_000

// the summary is a few sentences at most. the limit leaves room for reasoning, which the model bills as output
const MAX_SUMMARY_OUTPUT_TOKENS = 8192

// how long the summary's model call may take before it aborts
const SUMMARY_TIMEOUT_MS = 30_000

// what a field the prompt asks for reads as if it has no value
const NO_INPUT = "none"

// what a written Topic Post's summary is written from: its title and its stored body
type WrittenTopicPostSummaryInput = { kind?: "written"; title: string; html: string }

// what a link Topic Post's summary is written from: its title, its note's body, its link, its page's text, and its
// Topic
type LinkTopicPostSummaryInput = {
	kind: "link"
	title: string
	html: string
	// the shared article, its page's stored text or its link preview's text, and its Topic
	linkUrl: string
	pageText: string
	isLinkPreview?: boolean
	topicName: string
	topicPrompt: string
}
export type TopicPostSummaryInput = WrittenTopicPostSummaryInput | LinkTopicPostSummaryInput

/**
 * Builds the summary prompt, with the Topic Post's words, and a link Topic Post's page, its Topic, and the last
 * summary's rejection, each fenced as untrusted and the text limited in length.
 */
export async function buildTopicPostSummaryPrompt(
	topicPostSummaryInput: TopicPostSummaryInput,
	rejectionReason?: string,
): Promise<BuiltPrompt> {
	// a written Topic Post's prompt reads its title and its text
	if (topicPostSummaryInput.kind !== "link") {
		const { title, html } = topicPostSummaryInput
		const [{ template, registryPrompt }, summaryBlocks] = await Promise.all([
			fetchPromptTemplate("summarize-topic-post"),
			loadTopicPostSummaryBlocks("post"),
		])
		const prompt = writePrompt(
			template,
			{ title: toOneLineText(title), post: toHtmlText(html).slice(0, MAX_SUMMARY_TOPIC_POST_CHARS) },
			summaryBlocks,
		)
		return { prompt, name: "summarize-topic-post", registryPrompt }
	}

	// a link Topic Post's prompt reads its Topic, the page's site and text, its title, and its note
	const { title, html, linkUrl, pageText, topicName, topicPrompt } = topicPostSummaryInput
	const [{ template, registryPrompt }, summaryBlocks] = await Promise.all([
		fetchPromptTemplate("summarize-link-topic-post"),
		loadTopicPostSummaryBlocks("article"),
	])
	const prompt = writePrompt(
		template,
		{
			topicName: toOneLineText(topicName),
			topicPrompt: topicPrompt.trim() || NO_INPUT,
			domain: toHostWithoutWww(linkUrl),
			title: toOneLineText(title),
			page: pageText.slice(0, MAX_SUMMARY_TOPIC_POST_CHARS),
			note: toHtmlText(html) || NO_INPUT,
			rejectionReason: rejectionReason ?? NO_INPUT,
		},
		summaryBlocks,
	)
	return { prompt, name: "summarize-link-topic-post", registryPrompt }
}

// the length and voice rules both summary prompts share, each written before it is spliced, for a Topic Post or an
// article
async function loadTopicPostSummaryBlocks(subjectNoun: string): Promise<Record<string, string>> {
	const [lengthBlock, voiceBlock] = await Promise.all([
		loadPromptFragment("topic-post-summary-length", { maxChars: String(TOPIC_POST_SUMMARY_MAX_CHARS) }),
		loadPromptFragment("topic-post-summary-voice", { subjectNoun }),
	])
	return { lengthBlock, voiceBlock }
}

// a written summary, or null for a link Topic Post's summary that still repeated its page after one rewrite, with what
// every call cost together
type TopicPostSummary = { summary: string | null; costDollars: number }

/**
 * Writes one Topic Post's summary within the summary limit, billed to the given key. A link Topic Post's summary that
 * borrows a clause or adds an unsupported number gets one rewrite with feedback. A second rejected draft returns
 * null. Both calls count toward the cost.
 * Throws an error on an empty result.
 */
export async function summarizeTopicPost({
	litellmApiKey,
	...topicPostSummaryInput
}: TopicPostSummaryInput & { litellmApiKey?: string }): Promise<TopicPostSummary> {
	// the first summary, which is a written Topic Post's only one
	const firstSummaryDraft = await writeSummaryDraft({ topicPostSummaryInput, litellmApiKey })
	if (topicPostSummaryInput.kind !== "link") {
		return firstSummaryDraft
	}

	// Check the exact evidence sent to the model before spending the existing rewrite.
	const { pageText, title } = topicPostSummaryInput
	const page = pageText.slice(0, MAX_SUMMARY_TOPIC_POST_CHARS)
	const index = toPageTextIndex({ pageText: page, title })
	const rejectionReason = checkArticleSummary(firstSummaryDraft.summary, index, `${page} ${title}`)
	if (!rejectionReason) {
		return firstSummaryDraft
	}

	// Bill both drafts even when neither is fit to publish.
	const secondSummaryDraft = await writeSummaryDraft({ topicPostSummaryInput, litellmApiKey, rejectionReason })
	const costDollars = firstSummaryDraft.costDollars + secondSummaryDraft.costDollars
	return {
		summary: checkArticleSummary(secondSummaryDraft.summary, index, `${page} ${title}`)
			? null
			: secondSummaryDraft.summary,
		costDollars,
	}
}

// Compare short clauses across ordinary changes of person or number.
function clauseWords(words: string[]): string[] {
	return words.map((word) => word.replace(/^([a-z]{2,}[a-rt-z])s$/, "$1"))
}

// Check for a borrowed clause inside the same sentence with its other words rearranged.
function rearrangedClause(sentence: string[], summaryWords: Set<string>): boolean {
	const shared = new Set(sentence.filter((word) => summaryWords.has(word)))
	return shared.size >= 9 && shared.size >= new Set(sentence).size * 0.6
}

// Find matching positions within each sentence before checking the length or order.
function* matchingPhrases(summaryWords: string[], sentences: string[][]) {
	// Index the summary, which is much shorter than the page.
	const positions = new Map<string, number>()
	for (let start = 0; start + 5 <= summaryWords.length; start++) {
		positions.set(summaryWords.slice(start, start + 5).join(" "), start)
	}
	const distinctWords = new Set(summaryWords)
	// Check the coverage of a sentence only once.
	for (const original of sentences) {
		const sentence = clauseWords(original)
		let rearranged: boolean | undefined
		for (let start = 0; start + 5 <= sentence.length; start++) {
			const match = positions.get(sentence.slice(start, start + 5).join(" "))
			// Delay the sentence comparison until the first match.
			if (match !== undefined) {
				rearranged ??= rearrangedClause(sentence, distinctWords)
				yield { match, original, sentence, start, rearranged }
			}
		}
	}
}

// Keep one isolated short phrase. Retry a longer copy, a rearranged sentence or two separate passages.
function copiedArticlePhrases(summary: string, index: PageTextIndex): string | undefined {
	const words = summary.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
	const title = index.titleWords.join(" ")
	const prose = title ? words.join(" ").replaceAll(title, "\n").split(" ") : words
	const summaryWords = clauseWords(prose)
	let firstMatch: number | undefined
	for (const { match, original, sentence, start, rearranged } of matchingPhrases(summaryWords, index.pageSentences)) {
		// Catch a copied opening even when the ending changed.
		const passage = original.slice(start, start + 5).join(" ")
		if (
			start + 7 <= sentence.length &&
			sentence.slice(start, start + 7).join(" ") === summaryWords.slice(match, match + 7).join(" ")
		) {
			return original.slice(start, start + 7).join(" ")
		}
		// Quote the matching words for the rewrite even if the rest moved around.
		if (rearranged) {
			return passage
		}
		// Count only distinct passages with no overlap in the draft.
		if (firstMatch !== undefined && Math.abs(firstMatch - match) >= 5) {
			return `${prose.slice(firstMatch, firstMatch + 5).join(" ")} … ${passage}`
		}
		firstMatch ??= match
	}
	return undefined
}

// Ground the article's claims in the part Carl could read.
function checkArticleSummary(summary: string, index: PageTextIndex, evidence: string): string | undefined {
	const copy = findRepeatedPageText(summary, index) ?? copiedArticlePhrases(summary, index)
	if (copy) {
		return `The last summary repeated these words of the article: "${copy}". Say it in your own words.`
	}
	// Reject numbers missing from the page, including decimals.
	const numberPattern = /\d+(?:[.,]\d+)*/g
	const supported = new Set(evidence.match(numberPattern))
	if (summary.match(numberPattern)?.some((value) => !supported.has(value))) {
		return "Remove numbers that do not appear in the article."
	}
	// Keep the model's internal drafting notes out of the published take.
	if (/<\/?(?:mm:)?think>/i.test(summary)) {
		return "Leave out drafting notes."
	}
	return undefined
}

// one summary call's input, the key that pays, and why the last summary was rejected, if one was
type WriteSummaryDraftOptions = {
	topicPostSummaryInput: TopicPostSummaryInput
	litellmApiKey?: string
	rejectionReason?: string
}

// write one summary, cut at the limit, with what the call cost. an empty summary is a failed call
async function writeSummaryDraft({
	topicPostSummaryInput,
	litellmApiKey,
	rejectionReason,
}: WriteSummaryDraftOptions): Promise<{ summary: string; costDollars: number }> {
	const summaryPrompt = await buildTopicPostSummaryPrompt(topicPostSummaryInput, rejectionReason)
	const settings = {
		model: topicPostSummaryInput.kind === "link" ? scoreModel(litellmApiKey) : cheapModel(litellmApiKey),
		prompt: summaryPrompt.prompt,
		maxOutputTokens: MAX_SUMMARY_OUTPUT_TOKENS,
		abortSignal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
		...promptTelemetry(summaryPrompt),
	}
	// Keep a written post in prose. Give a link one takeaway and its audience.
	const { text, usage } =
		topicPostSummaryInput.kind === "link"
			? await writeArticleTake(settings, topicPostSummaryInput)
			: await generateText(settings)

	// an empty summary is a failed call, and a long one is cut at the limit
	const summary = toOneLineText(text).slice(0, TOPIC_POST_SUMMARY_MAX_CHARS)
	if (!summary) {
		throw new Error("Empty topic post summary")
	}
	return {
		summary,
		costDollars:
			topicPostSummaryInput.kind === "link"
				? premiumModelCost(usage)
				: tokenCost(usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS),
	}
}

// Keep one sentence per field so additional examples cannot turn the take into a retelling.
const sentenceBreaks = new Intl.Segmenter("en", { granularity: "sentence" })

function firstSentence(text: string): string {
	const field = toOneLineText(text)
	const first = sentenceBreaks.segment(field).containing(0)?.segment.trim()
	// Keep abbreviations in names and titles with the sentence they introduce.
	return first && !/\b(?:[A-Z]|Dr|Mr|Ms|Mrs|Prof|St)\.$/.test(first) ? first : field
}

// Use two short fields to keep reasoning and supporting lists out of the published take.
async function writeArticleTake(settings: Parameters<typeof generateText>[0], article: LinkTopicPostSummaryInput) {
	const { output, usage } = await generateText({
		...settings,
		output: Output.object({
			schema: z.object({ isPreview: z.boolean(), takeaway: z.string(), audience: z.string() }),
		}),
	})
	// Mark a known link preview even if its text contains no paywall notice.
	const take = toOneLineText(`${firstSentence(output.takeaway)} ${firstSentence(output.audience)}`)
	const previewOnly = article.isLinkPreview || output.isPreview
	const text = previewOnly && !/\bpreview\b/i.test(take) ? `I could read only a preview. ${take}` : take
	return { text, usage }
}
