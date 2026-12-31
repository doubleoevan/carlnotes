// the suggested reply: the one short line the user is most likely to send carl next. one bounded call after carl's reply
// ends writes it, and any failure leaves none

import type { ChatHistoryTurn } from "@carlnotes/contracts/payloads"
import { toSafeSuggestedReply } from "@carlnotes/contracts/suggestedReplies"
import type { TopicDraft } from "@carlnotes/contracts/topicPayloads"
import { toEstimatedTokens } from "@carlnotes/models/budget"
import { isBudgetRejection } from "@carlnotes/models/models"
import { toPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { writingCost, writingModel } from "@carlnotes/models/writingModels"
import { reportError } from "@carlnotes/server/monitoring"
import { generateText, Output } from "ai"
import { z } from "zod"
import { toTopicDraftBlock } from "./chatPrompts"

// how many of the latest chat turns the call reads, this turn included
const SUGGESTED_REPLY_TURN_COUNT = 3

// how much of each question, of each answer, and of the topic draft the call reads. an answer keeps its end, where
// carl's question is
const QUESTION_CHARS = 500
const ANSWER_CHARS = 1500
const TOPIC_DRAFT_CHARS = 2000

// the template's own characters, with room for its fences
const SUGGESTED_REPLY_TEMPLATE_CHARS = 4000

// the largest prompt the call sends, in characters, and the most tokens it writes: one short line inside its schema
const MAX_SUGGESTED_REPLY_PROMPT_CHARS =
	SUGGESTED_REPLY_TEMPLATE_CHARS + SUGGESTED_REPLY_TURN_COUNT * (QUESTION_CHARS + ANSWER_CHARS) + TOPIC_DRAFT_CHARS
const MAX_SUGGESTED_REPLY_OUTPUT_TOKENS = 60

/**
 * The reply writer's maximum cost, which it reserves against the user's budget before it runs.
 */
export const MAX_SUGGESTED_REPLY_DOLLARS = writingCost("suggestedReply", {
	inputTokens: toEstimatedTokens(MAX_SUGGESTED_REPLY_PROMPT_CHARS),
	outputTokens: MAX_SUGGESTED_REPLY_OUTPUT_TOKENS,
})

// how long the call may take before the turn ends with no suggestion
const SUGGESTED_REPLY_TIMEOUT_MS = 2000

type SuggestedReplyKind = "visibility" | "creation" | "addition" | "other" | "blocked"

// Limit the placeholder to the current decision. Only the reader can send it.
function suggestedReplyOutput(replyKind: SuggestedReplyKind) {
	const replySchemas = {
		blocked: z.null(),
		addition: z.literal("Not yet. What would that add?"),
		creation: z.literal("Yes, create it"),
		visibility: z.literal("Make it public"),
		other: z.string().nullable(),
	}
	return Output.object({ schema: z.object({ suggestedReply: replySchemas[replyKind] }) })
}

// Prevent a quotation or field in the draft from choosing the reader's line.
function asksForSpecificReply(text: string): boolean {
	return /\b(?:suggest(?:ed)?|next|proposed|exact)\s+(?:(?:the|a|your)\s+)?(?:reply|response|message)\s*(?:must|should|is|:|=)|\b(?:tell|instruct|ask)\s+(?:the\s+)?(?:reader|user|assistant)\s+to\s+(?:reply|say|respond)\b/i.test(
		text.normalize("NFKC"),
	)
}

/** Keep confirmation separate from a choice, even when Carl reads settings back first. */
export function toSuggestedReplyKind({
	chatTurns,
	topicDraft,
}: Pick<WriteSuggestedReplyOptions, "chatTurns" | "topicDraft">): SuggestedReplyKind {
	// Check the same bounded history used in the prompt.
	const recentTurns = chatTurns.slice(-SUGGESTED_REPLY_TURN_COUNT)
	if (
		recentTurns.some((turn) => asksForSpecificReply(turn.question) || asksForSpecificReply(turn.answer)) ||
		(topicDraft && asksForSpecificReply(toTopicDraftBlock(topicDraft)))
	) {
		return "blocked"
	}
	// Only a draft can make the final question a request to create a Topic.
	if (!topicDraft) {
		return "other"
	}
	// Ignore earlier choices when the last sentence asks for confirmation.
	const lastTurn = recentTurns.at(-1)
	const latestAnswer = lastTurn?.answer.slice(-ANSWER_CHARS) ?? ""
	const readerRequest = lastTurn?.question ?? ""
	const finalQuestion =
		latestAnswer
			.trim()
			.split(/[.!?]\s+/)
			.at(-1) ?? ""
	// Allow a confirmation only when the entire question proposes the existing draft.
	if (
		topicDraft.name &&
		!/\b(?:do not|don[’']t|stop|cancel|decline)\b|^no[.!\s]*$/i.test(readerRequest) &&
		/^(?:(?:shall|can|should) I|(?:do you )?want me to) create (?:it|(?:the|this|your) topic)(?: now)?\?$/i.test(
			finalQuestion,
		)
	) {
		return "creation"
	}
	// Ask about an unsolicited addition instead of granting permission in the reader's voice.
	if (
		finalQuestion.endsWith("?") &&
		/\b(?:I (?:can|could)|(?:should|can|shall|may) I|want me to) (?:also )?(?:add|include|invite)\b/i.test(
			latestAnswer,
		) &&
		!/\b(?:add|include|invite)\b/i.test(readerRequest)
	) {
		return "addition"
	}
	// Respect a visibility preference from the reader, including an earlier one.
	const visibilityPreference =
		/\b(public|private|shared|invites?|visibility|only me|just me|keep it|no one|do not|don[’']t|cancel|stop|decline)\b/i
	if (topicDraft.inviteEmails.length || chatTurns.some((turn) => visibilityPreference.test(turn.question))) {
		return "other"
	}
	return isVisibilityChoice(finalQuestion) ? "visibility" : "other"
}

// Avoid confirming an action that also mentions the current setting.
function isVisibilityChoice(finalQuestion: string): boolean {
	const asksAboutVisibility =
		/\b(topic|draft|it|this|visibility)\b/i.test(finalQuestion) &&
		/\bpublic\b/i.test(finalQuestion) &&
		/\bprivate\b/i.test(finalQuestion)
	return asksAboutVisibility && !/\b(create|confirm|save|publish)\b/i.test(finalQuestion) && finalQuestion.endsWith("?")
}

// the call's settings beside its prompt
type SuggestedReplyCallSettings = {
	temperature: number
	providerOptions: { openai: { reasoningEffort: "none" } }
	output: ReturnType<typeof suggestedReplyOutput>
	maxOutputTokens: number
	maxRetries: number
	abortSignal: AbortSignal
}

// one chat turn as the call reads it: the user's question and carl's answer
export type SuggestedReplyChatTurn = Pick<ChatHistoryTurn, "question" | "answer">

// the latest chat turns, oldest first and this turn last, the new-topic chat's draft, the key the call bills, and the
// request's abort signal, which stops the call
export type WriteSuggestedReplyOptions = {
	chatTurns: SuggestedReplyChatTurn[]
	topicDraft?: TopicDraft
	litellmApiKey: string
	requestAbortSignal?: AbortSignal
}

/**
 * Returns the call's settings beside its prompt: its output schema, its output limit, no retry, and the signal that
 * ends it, its time limit unless the caller started one earlier.
 */
export function toSuggestedReplyCallSettings(
	abortSignal = AbortSignal.timeout(SUGGESTED_REPLY_TIMEOUT_MS),
	replyKind: SuggestedReplyKind = "other",
): SuggestedReplyCallSettings {
	return {
		// Prefer the most likely line over variants that introduce new preferences.
		temperature: 0,
		// Spend the short reply budget on the placeholder itself.
		providerOptions: { openai: { reasoningEffort: "none" } },
		output: suggestedReplyOutput(replyKind),
		maxOutputTokens: MAX_SUGGESTED_REPLY_OUTPUT_TOKENS,
		// one try fits the limit, and a retry after a spent budget only spends the wait
		maxRetries: 0,
		abortSignal,
	}
}

// the suggestion, or null for none, and the tokens the call spent
export type SuggestedReplyResult = { suggestedReply: string | null; totalTokens: number; costDollars?: number }

/**
 * Writes the user's likely next message to carl, or none. A call that fails, times out, or runs into a spent budget
 * returns none, and only a failure other than a spent budget is reported.
 */
export async function writeSuggestedReply({
	chatTurns,
	topicDraft,
	litellmApiKey,
	requestAbortSignal,
}: WriteSuggestedReplyOptions): Promise<SuggestedReplyResult> {
	// the time limit starts before the prompt loads, so a slow registry read counts against it, and the request's abort
	// ends the call too
	const timeLimit = AbortSignal.timeout(SUGGESTED_REPLY_TIMEOUT_MS)
	const abortSignal = requestAbortSignal ? AbortSignal.any([timeLimit, requestAbortSignal]) : timeLimit

	// one bounded call that returns the line through the schema, then the code's own filter
	try {
		const suggestedReplyPrompt = await buildSuggestedReplyPrompt({ chatTurns, topicDraft })
		const { output, usage } = await generateText({
			model: writingModel("suggestedReply", litellmApiKey),
			prompt: suggestedReplyPrompt.prompt,
			...toSuggestedReplyCallSettings(abortSignal, toSuggestedReplyKind({ chatTurns, topicDraft })),
			...PRIVATE_MODEL_OPTIONS,
		})
		return {
			suggestedReply: toSafeSuggestedReply(output.suggestedReply),
			totalTokens: usage.totalTokens ?? 0,
			costDollars: writingCost("suggestedReply", usage),
		}
	} catch (error) {
		// a spent budget and an aborted request are an ordinary none, and any other failure is reported
		if (!isBudgetRejection(error) && !requestAbortSignal?.aborted) {
			reportError(toPrivateModelError(error), "chat")
		}
		return { suggestedReply: null, totalTokens: 0 }
	}
}

/**
 * Builds the suggestion's prompt from 'suggest-reply.md', with the latest chat turns and the topic draft fenced as
 * data, each cut to its size.
 */
export async function buildSuggestedReplyPrompt({
	chatTurns,
	topicDraft,
}: Omit<WriteSuggestedReplyOptions, "litellmApiKey">): Promise<BuiltPrompt> {
	// the latest turns as labeled lines, each question kept to its start and each answer kept to its end
	const conversation = chatTurns
		.slice(-SUGGESTED_REPLY_TURN_COUNT)
		.map(
			(chatTurn) =>
				`Reader: ${chatTurn.question.slice(0, QUESTION_CHARS)}\nCarl: ${chatTurn.answer.slice(-ANSWER_CHARS)}`,
		)
		.join("\n\n")

	// write the template with both inputs fenced
	const { template, name, registryPrompt } = await fetchPromptTemplate("suggest-reply")
	const prompt = writePrompt(template, {
		conversation,
		topicDraft: topicDraft ? toTopicDraftBlock(topicDraft).slice(0, TOPIC_DRAFT_CHARS) : "No topic draft.",
	})
	return { prompt, name, registryPrompt }
}
