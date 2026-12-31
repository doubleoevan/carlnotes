// the largest cost of one chat turn, which the api reserves against the user's budget before the turn runs

import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import type { ChatAttachment, ChatHistoryTurn } from "@carlnotes/contracts/payloads"
import { MAX_ATTACHMENT_CONTEXT_CHARS } from "@carlnotes/contracts/topics"
import {
	EMBED_COST_PER_MILLION_TOKENS,
	EXA_COST_PER_SEARCH,
	maxChatCallDollars,
	toEstimatedTokens,
	tokenCost,
} from "@carlnotes/models/budget"
import { writingCost } from "@carlnotes/models/writingModels"
import { toModelMessages } from "./chatMessages"
import { MAX_RESOURCE_CHARS, MAX_RETRIEVED_FINDINGS, MAX_WEB_RESULT_BYTES } from "./chatRetrievalLimits"
import type { ChatWritingTask } from "./chatWritingTask"
import { MAX_TURN_OUTPUT_TOKENS, MAX_TURN_STEPS } from "./index"
import { MAX_PODCAST_REPLY_OUTPUT_TOKENS } from "./podcastReply"
import { TOPIC_MEMORY_QUERY_CHARS } from "./searchTopicMemories"
import { AUTOMATIC_TOPIC_MEMORY_BYTES, CHAT_TOPIC_MEMORY_BYTES, TOPIC_MEMORY_SEARCH_LIMIT } from "./topicMemoryContext"

// allow for the search schema, instructions and tool message formatting on every step
const CHAT_TOOL_PROMPT_TOKENS = 3000

// the system prompt's largest template with its blocks, the scan summaries, and the docs sections, in characters
const MAX_CHAT_PROMPT_TEMPLATE_CHARS = 28_000

// the largest system prompt a chat turn builds around the user's words, in characters: the template, the retrieved
// findings, and the topic's attachment context
const MAX_CHAT_SYSTEM_PROMPT_CHARS =
	MAX_CHAT_PROMPT_TEMPLATE_CHARS + MAX_RETRIEVED_FINDINGS * MAX_RESOURCE_CHARS + MAX_ATTACHMENT_CONTEXT_CHARS

// the characters an attached image is priced at, about the tokens a model reads one picture as
const IMAGE_ATTACHMENT_CHARS = 8000

// the user's words that a chat turn sends beside its system prompt, in characters, whether the turn is a question
// asked from the podcast player, and the Security chat alias's prices on a Security Topic
export type MaxChatTurnDollarsOptions = {
	writer?: ChatWritingTask
	messageChars: number
	shouldReadTopicMemories?: boolean
	canCheckAgreement?: boolean
	isPodcastReply?: boolean
	securityChatPrices?: ModelTokenPrices | null
}

// a private chat turn's question, the history it sends, and its attachments
export type ToChatTurnMessageCharsOptions = {
	question: string
	history: ChatHistoryTurn[]
	chatAttachments: ChatAttachment[]
}

/**
 * Estimates the full turn reservation at the rates for the selected chat model.
 */
export function maxChatTurnDollars({
	writer = "topicChat",
	messageChars: chatMessageChars,
	shouldReadTopicMemories = false,
	canCheckAgreement = true,
	isPodcastReply = false,
	securityChatPrices = null,
}: MaxChatTurnDollarsOptions): number {
	// Price the largest possible reply separately from the agreement check.
	const baseInputTokens = toEstimatedTokens(MAX_CHAT_SYSTEM_PROMPT_CHARS + chatMessageChars)
	const maxReplyTokens = isPodcastReply ? MAX_PODCAST_REPLY_OUTPUT_TOKENS : MAX_TURN_OUTPUT_TOKENS
	const baseCallDollars = maxChatCallDollars({
		inputTokens: baseInputTokens,
		outputTokens: maxReplyTokens,
		securityChatPrices,
	})
	if (isPodcastReply) {
		return baseCallDollars
	}

	// reserve every possible external dispatch even if they all run in parallel
	const webSearchDollars = MAX_TURN_STEPS * EXA_COST_PER_SEARCH
	if (!shouldReadTopicMemories) {
		const replyDollars =
			writer === "topicChat" || securityChatPrices
				? baseCallDollars
				: writingCost(writer, { inputTokens: baseInputTokens, outputTokens: maxReplyTokens })
		return MAX_TURN_STEPS * replyDollars + baseCallDollars + webSearchDollars
	}

	// reserve a separate agreement call only when the previous turn could supply a proposal
	const agreementDollars = canCheckAgreement ? baseCallDollars : 0
	const chatReplyDollars = toTopicChatReplyDollars({
		inputTokens: baseInputTokens,
		outputTokens: maxReplyTokens,
		securityChatPrices,
	})
	return chatReplyDollars + agreementDollars + webSearchDollars + toChatEmbeddingDollars(chatMessageChars)
}

// count each prior output once per later step and allow every tool result as early as step two
function toTopicChatReplyDollars({
	inputTokens: baseInputTokens,
	outputTokens: maxReplyTokens,
	securityChatPrices,
}: Parameters<typeof maxChatCallDollars>[0]): number {
	const initialPromptTokens = baseInputTokens + AUTOMATIC_TOPIC_MEMORY_BYTES + CHAT_TOOL_PROMPT_TOKENS
	const toolResultTokens = CHAT_TOPIC_MEMORY_BYTES - AUTOMATIC_TOPIC_MEMORY_BYTES + MAX_WEB_RESULT_BYTES
	let chatReplyDollars = 0

	// allow one token per byte of background and search results
	for (let priorStepCount = 0; priorStepCount < MAX_TURN_STEPS; priorStepCount++) {
		const priorStepTokens = priorStepCount * maxReplyTokens + (priorStepCount ? toolResultTokens : 0)
		chatReplyDollars += maxChatCallDollars({
			inputTokens: initialPromptTokens + priorStepTokens,
			outputTokens: maxReplyTokens,
			securityChatPrices,
		})
	}
	return chatReplyDollars
}

// cover the question and both independent searches, including their embedding instructions
function toChatEmbeddingDollars(chatMessageChars: number): number {
	const questionEmbeddingTokens = 4 * chatMessageChars + 200
	const searchEmbeddingTokens = TOPIC_MEMORY_SEARCH_LIMIT * (4 * TOPIC_MEMORY_QUERY_CHARS + 200)
	return tokenCost(questionEmbeddingTokens + searchEmbeddingTokens, EMBED_COST_PER_MILLION_TOKENS)
}

/**
 * Returns how many characters a private chat turn sends beside its system prompt: the conversation as the model reads
 * it, each attached text, and each attached image at the characters an image is priced at.
 */
export function toChatTurnMessageChars({ question, history, chatAttachments }: ToChatTurnMessageCharsOptions): number {
	return JSON.stringify(toModelMessages(history, question)).length + toAttachmentChars(chatAttachments)
}

/**
 * Returns the characters that attachments add to a chat turn: each text's own length, and each image at the
 * characters an image is priced at.
 */
export function toAttachmentChars(chatAttachments: ChatAttachment[]): number {
	return chatAttachments.reduce(
		(attachmentChars, chatAttachment) =>
			attachmentChars + (chatAttachment.kind === "text" ? chatAttachment.text.length : IMAGE_ATTACHMENT_CHARS),
		0,
	)
}
