// a published Topic Post's summary for its info popup and its page's description: a written Topic Post's from its title
// and text, and a link Topic Post's, checked against its page's text, from its Topic, its page, and its note

import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { toHtmlText, toOneLineText } from "@carlnotes/contracts/text"
import { TOPIC_POST_SUMMARY_MAX_CHARS } from "@carlnotes/contracts/topicPosts"
import { CHEAP_COST_PER_MILLION_TOKENS, tokenCost } from "@carlnotes/models/budget"
import { cheapModel } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText } from "ai"
import { findRepeatedPageText, toPageTextIndex } from "./pageTextRuns"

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
 * repeats 10 words in a row of its page, or one of its sentences with a word or two changed, is written once more with
 * the reason, and a second that does returns null.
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

	// a link Topic Post's summary that repeats the part of its page the prompt reads is written once more with the run it
	// repeated
	const { pageText, title } = topicPostSummaryInput
	const pageTextIndex = toPageTextIndex({ pageText: pageText.slice(0, MAX_SUMMARY_TOPIC_POST_CHARS), title })
	const firstRepeatedPageText = findRepeatedPageText(firstSummaryDraft.summary, pageTextIndex)
	if (!firstRepeatedPageText) {
		return firstSummaryDraft
	}

	// the second draft, with both drafts' cost
	const rejectionReason = `The last summary repeated these words of the article: "${firstRepeatedPageText}". Say it in your own words.`
	const secondSummaryDraft = await writeSummaryDraft({ topicPostSummaryInput, litellmApiKey, rejectionReason })
	const costDollars = firstSummaryDraft.costDollars + secondSummaryDraft.costDollars

	// a second summary that still repeats the page is not kept
	const secondRepeatedPageText = findRepeatedPageText(secondSummaryDraft.summary, pageTextIndex)
	return { summary: secondRepeatedPageText ? null : secondSummaryDraft.summary, costDollars }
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
	const { text, usage } = await generateText({
		model: cheapModel(litellmApiKey),
		prompt: summaryPrompt.prompt,
		maxOutputTokens: MAX_SUMMARY_OUTPUT_TOKENS,
		abortSignal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
		...promptTelemetry(summaryPrompt),
	})

	// an empty summary is a failed call, and a long one is cut at the limit
	const summary = toOneLineText(text).slice(0, TOPIC_POST_SUMMARY_MAX_CHARS)
	if (!summary) {
		throw new Error("Empty topic post summary")
	}
	return { summary, costDollars: tokenCost(usage.totalTokens ?? 0, CHEAP_COST_PER_MILLION_TOKENS) }
}
