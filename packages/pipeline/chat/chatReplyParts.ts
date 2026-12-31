import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import type { ChatToolCall } from "@carlnotes/contracts/payloads"
import { toSecurityChatSpend } from "@carlnotes/models/budget"
import { writingCost } from "@carlnotes/models/writingModels"
import type { LanguageModelUsage, TextStreamPart, ToolSet } from "ai"
import type { ChatWritingTask } from "./chatWritingTask"
import type { ChatReplyCompletion, ChatReplyPart } from "./index"
import type { RetrievedFinding } from "./retrieveFindings"
import type { SearchTotal } from "./search"
import type { ChatTopicMemories } from "./searchTopicMemories"
import { TOPIC_ACCESS_CHECK_INTERVAL_MS } from "./topicMemoryAccess"
import { needsAnswerCheck, SENTENCE_BREAK } from "./topicMemoryAnswers"

type TopicAnswerStreamOptions = { shouldWaitForAnswerCheck: boolean; hasCheckedEditSentences: boolean }

/**
 * Streams complete ordinary sentences until the first uncertain sentence or tool call.
 */
function createTopicAnswerStream({ shouldWaitForAnswerCheck, hasCheckedEditSentences }: TopicAnswerStreamOptions): {
	deliveredText: string
	pendingReplyText: string[]
	takeCheckedText: (chatReplyDelta: string) => string
	stopStreaming: () => void
} {
	const pendingReplyText: string[] = []
	let pendingSentence = ""
	let deliveredText = ""
	let isWaitingForCompletion = shouldWaitForAnswerCheck
	let nextReplyBatchAtMs = 0
	let checkedSentenceEnd = 0
	// preserve the original chunks if completion can replay them unchanged
	function takeCheckedText(chatReplyDelta: string): string {
		pendingReplyText.push(chatReplyDelta)
		if (isWaitingForCompletion) {
			return ""
		}
		// recheck punctuation or a partial paragraph break spanning the last two deltas
		const sentenceBreaks = new RegExp(SENTENCE_BREAK)
		sentenceBreaks.lastIndex = Math.max(checkedSentenceEnd + 1, pendingSentence.length - 3)
		pendingSentence += chatReplyDelta
		let sentenceStart = checkedSentenceEnd
		// stop before any sentence the saved answer could omit
		for (const sentenceBreak of pendingSentence.matchAll(sentenceBreaks)) {
			if (needsAnswerCheck(pendingSentence.slice(sentenceStart, sentenceBreak.index))) {
				isWaitingForCompletion = true
				break
			}
			sentenceStart = sentenceBreak.index
		}
		// the edit check already consumed the space after the last complete sentence
		if (
			hasCheckedEditSentences &&
			!isWaitingForCompletion &&
			/[.!?]$/.test(pendingSentence) &&
			!needsAnswerCheck(pendingSentence.slice(sentenceStart))
		) {
			sentenceStart = pendingSentence.length
		}
		// batch sentences between live grant checks instead of querying per token
		checkedSentenceEnd = sentenceStart
		if (!checkedSentenceEnd || performance.now() < nextReplyBatchAtMs) {
			return ""
		}
		nextReplyBatchAtMs = performance.now() + TOPIC_ACCESS_CHECK_INTERVAL_MS
		checkedSentenceEnd = 0
		// let step completion trim any trailing spaces
		const completeSentenceText = pendingSentence.slice(0, sentenceStart).trimEnd()
		const checkedReplyText = deliveredText ? completeSentenceText : completeSentenceText.trimStart()
		pendingSentence = pendingSentence.slice(completeSentenceText.length)
		deliveredText += checkedReplyText
		return checkedReplyText
	}
	return {
		takeCheckedText,
		pendingReplyText,
		get deliveredText(): string {
			return deliveredText
		},
		stopStreaming: () => {
			isWaitingForCompletion = true
		},
	}
}

type ToReplyPartsOptions = {
	modelStream: AsyncIterable<TextStreamPart<ToolSet>>
	serverToolCalls: ChatToolCall[]
	topicMemories?: ChatTopicMemories
	checkAccess?: ChatTopicMemories["checkAccess"]
	hasCheckedEditSentences?: boolean
	completion: Promise<ChatReplyCompletion>
}

/**
 * Checks private Topic chat text before delivery, including words written before a tool call.
 */
export async function* toReplyParts({
	modelStream: chatModelStream,
	serverToolCalls,
	topicMemories,
	checkAccess: checkTopicAccess = topicMemories?.checkAccess,
	hasCheckedEditSentences = false,
	completion: replyCompletion,
}: ToReplyPartsOptions): AsyncGenerator<ChatReplyPart> {
	let deliveredToolResultCount = serverToolCalls.length
	const topicAnswerStream = checkTopicAccess
		? createTopicAnswerStream({
				shouldWaitForAnswerCheck: topicMemories?.shouldWaitForAnswerCheck() ?? true,
				hasCheckedEditSentences,
			})
		: undefined
	// forward the server's calls first
	for (const serverToolCall of serverToolCalls) {
		await requireReplyAccess(checkTopicAccess, false)
		yield { type: "tool-result", toolCall: serverToolCall }
	}
	for await (const modelStreamPart of chatModelStream) {
		// require a fresh grant for each visible batch, including the first sentence
		const chatReplyPart = toModelReplyPart(modelStreamPart, topicAnswerStream)
		await requireReplyAccess(checkTopicAccess, !chatReplyPart)
		// count the markers a later history retry must skip
		if (chatReplyPart?.type === "tool-result") {
			deliveredToolResultCount++
		}
		if (chatReplyPart) {
			yield chatReplyPart
		}
	}
	// require the same text for the remaining stream and the transcript
	if (checkTopicAccess && topicAnswerStream) {
		yield* toCheckedReplyParts({
			checkAccess: checkTopicAccess,
			replyCompletion,
			pendingReplyText: topicAnswerStream.pendingReplyText,
			deliveredText: topicAnswerStream.deliveredText,
			toolResultCount: deliveredToolResultCount,
		})
	}
}

async function requireReplyAccess(
	checkTopicAccess: ChatTopicMemories["checkAccess"] | undefined,
	canReuseGrant: boolean,
): Promise<void> {
	if (checkTopicAccess && !(await checkTopicAccess(canReuseGrant))) {
		throw new Error("Topic access changed")
	}
}

// check private text before turning a model event into a visible reply
function toModelReplyPart(
	modelStreamPart: TextStreamPart<ToolSet>,
	topicAnswerStream?: ReturnType<typeof createTopicAnswerStream>,
): ChatReplyPart | undefined {
	switch (modelStreamPart.type) {
		case "text-delta": {
			const replyText = topicAnswerStream?.takeCheckedText(modelStreamPart.text) ?? modelStreamPart.text
			return replyText ? { type: "text", text: replyText } : undefined
		}
		// wait for the checked reply once a tool can change the evidence
		case "tool-call":
			topicAnswerStream?.stopStreaming()
			return
		// forward the marker without exposing the pending answer
		case "tool-result":
			return { type: "tool-result", toolCall: toChatToolCall(modelStreamPart) }
		case "error":
			throw modelStreamPart.error
	}
}

type CheckedReplyOptions = {
	deliveredText: string
	checkAccess: ChatTopicMemories["checkAccess"]
	replyCompletion: Promise<ChatReplyCompletion>
	pendingReplyText: string[]
	toolResultCount: number
}

async function* toCheckedReplyParts({
	checkAccess: checkTopicAccess,
	replyCompletion,
	pendingReplyText: pendingChatReplyText,
	deliveredText: deliveredReplyText,
	toolResultCount: deliveredToolResultCount,
}: CheckedReplyOptions): AsyncGenerator<ChatReplyPart> {
	// require a completed turn and a fresh grant before sending the remaining text
	const chatCompletion = await replyCompletion
	if (chatCompletion.isReplyIncomplete) {
		throw new Error("Topic chat reply did not finish")
	}
	if (!(await checkTopicAccess())) {
		throw new Error("Topic access changed")
	}
	// send a marker for any bounded retry performed after the writer stopped
	for (const chatToolCall of chatCompletion.toolCalls.slice(deliveredToolResultCount)) {
		yield { type: "tool-result", toolCall: chatToolCall }
	}

	// preserve chunk boundaries only when they reproduce the checked and stored text
	if (!chatCompletion.text.startsWith(deliveredReplyText)) {
		throw new Error("Topic reply changed after delivery")
	}
	const canReplayReplyChunks =
		!deliveredReplyText && !chatCompletion.hasCheckedTopicReply && pendingChatReplyText.join("") === chatCompletion.text
	const replyTextParts = canReplayReplyChunks
		? pendingChatReplyText
		: [chatCompletion.text.slice(deliveredReplyText.length)].filter(Boolean)
	// stop between chunks if the Topic grant changes
	for (const chatReplyText of replyTextParts) {
		if (!(await checkTopicAccess(true))) {
			throw new Error("Topic access changed")
		}
		yield { type: "text", text: chatReplyText }
	}
}

// one tool result as the call it records. a tool that returned nothing records "null"
function toChatToolCall(chatToolResult: { toolName: string; input: unknown; output: unknown }): ChatToolCall {
	// save only an inert marker, never raw search input, pages or continuations
	if (
		chatToolResult.toolName === "searchTopicMemories" ||
		(chatToolResult.toolName === "searchWeb" && chatToolResult.output === "Unavailable.")
	) {
		return { toolName: chatToolResult.toolName, input: {}, output: "null" }
	}
	return {
		toolName: chatToolResult.toolName,
		input: chatToolResult.input,
		output:
			typeof chatToolResult.output === "string"
				? chatToolResult.output
				: (JSON.stringify(chatToolResult.output) ?? "null"),
	}
}

// the reply's stream, its web searches, the calls the server made before it, and a Security Topic's prices
type ToChatReplyCompletionOptions = {
	writer?: ChatWritingTask
	chatReplySignal?: AbortSignal
	isMeteredTopicChat: boolean
	isSpoken: boolean
	topicMemories?: ChatTopicMemories
	currentFindings?: RetrievedFinding[]
	completedChatSteps: CompletedChatStep[]
	replyStream: {
		steps: PromiseLike<{ text: string }[]>
		usage: PromiseLike<LanguageModelUsage>
		toolResults: PromiseLike<{ toolName: string; input: unknown; output: unknown }[]>
	}
	// the searches, the server's calls, and the prices
	webSearchTotal: SearchTotal
	serverToolCalls: ChatToolCall[]
	securityChatPrices: ModelTokenPrices | null
}

/**
 * Records completed steps and uses the same checked answer for streaming and storage.
 */
export async function toChatReplyCompletion({
	writer,
	chatReplySignal,
	isMeteredTopicChat,
	isSpoken: isSpokenChatTurn,
	replyStream: chatReplyStream,
	webSearchTotal,
	serverToolCalls,
	securityChatPrices,
	topicMemories,
	completedChatSteps,
	currentFindings,
}: ToChatReplyCompletionOptions): Promise<ChatReplyCompletion> {
	// Wait for the SDK to publish usage before reading the completed steps.
	const finishedReplySteps = isMeteredTopicChat
		? await Promise.resolve(chatReplyStream.steps).catch(() => null)
		: await chatReplyStream.steps
	// Include steps completed before a tool call or interruption.
	const completedStepTokens = completedChatSteps.reduce((total, step) => total + (step.usage.totalTokens ?? 0), 0)
	const writerSpend =
		writer && completedChatSteps.length
			? {
					totalTokens: completedStepTokens,
					costDollars: completedChatSteps.reduce((total, step) => total + writingCost(writer, step.usage), 0),
				}
			: undefined
	if (isMeteredTopicChat) {
		const completedToolCalls = [
			...serverToolCalls,
			...completedChatSteps.flatMap((chatReplyStep) => chatReplyStep.toolResults.map(toChatToolCall)),
		]
		// record a bounded retry as an inert local search
		const writerAnswer = toStepsText(completedChatSteps)
		const checkedTopicReply =
			finishedReplySteps && topicMemories && !topicMemories.signal.aborted
				? await topicMemories.finishHistoryReply({ isSpokenChatTurn, writerAnswer, currentFindings })
				: undefined
		if (checkedTopicReply?.historyRetryText !== undefined) {
			completedToolCalls.push({ toolName: "searchTopicMemories", input: {}, output: "null" })
		}
		// retain completed usage without releasing draft words after a failed final step
		const isReplyIncomplete =
			finishedReplySteps === null || !!chatReplySignal?.aborted || !!topicMemories?.signal.aborted
		return {
			isReplyIncomplete,
			hasCheckedTopicReply: !!checkedTopicReply,
			text: isReplyIncomplete ? "" : (checkedTopicReply?.text ?? writerAnswer),
			totalTokens: completedStepTokens,
			writerSpend,
			toolCalls: completedToolCalls,
			searchCount: webSearchTotal.count,
			topicMemoryUsage: topicMemories?.usage,
		}
	}
	const chatReplyUsage = await chatReplyStream.usage
	// collect every tool the chat turn called, with its input and output
	const completedToolCalls = [...serverToolCalls, ...(await chatReplyStream.toolResults).map(toChatToolCall)]
	return {
		text: toStepsText(finishedReplySteps ?? []),
		totalTokens: writerSpend?.totalTokens ?? chatReplyUsage.totalTokens ?? 0,
		writerSpend,
		searchCount: webSearchTotal.count,
		toolCalls: completedToolCalls,
		securityChatSpend: toSecurityChatSpend(chatReplyUsage, securityChatPrices),
	}
}

export type CompletedChatStep = {
	text: string
	usage: LanguageModelUsage
	toolResults: { toolName: string; input: unknown; output: unknown }[]
}
/**
 * Joins nonempty model steps with a blank line.
 */
export function toStepsText(chatReplySteps: { text: string }[]): string {
	return chatReplySteps
		.map((chatReplyStep) => chatReplyStep.text.trim())
		.filter(Boolean)
		.join("\n\n")
}
