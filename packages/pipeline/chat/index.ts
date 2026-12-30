// the streamed chat reply: the context and prompt one chat turn reads, and the text, tool results, and cost its
// stream yields

import { toWordsWithoutModelMention } from "@carlnotes/contracts/chatMentions"
import {
	CANCEL_TOPIC_EDIT_TOOL,
	type ChatReplyLine,
	PROPOSE_TOPIC_EDIT_TOOL,
	TOPIC_SAVE_TOOL_NAMES,
} from "@carlnotes/contracts/chatTurns"
import type { InspectionKind, PodcastEpisodeSpeaker } from "@carlnotes/contracts/enums"
import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import type { ChatToolCall } from "@carlnotes/contracts/payloads"
import type { SecurityChatSpend } from "@carlnotes/models/budget"
import { chatModel, customerChatModel, readSecurityChatPrices } from "@carlnotes/models/models"
import { toPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_STREAM_OPTIONS } from "@carlnotes/models/privateModelOptions"
import type { BuiltPrompt } from "@carlnotes/models/prompts/fetch"
import { reportError } from "@carlnotes/server/monitoring"
import { type StreamTextTransform, stepCountIs, streamText, type TextStreamPart, type ToolSet } from "ai"
import { type ChatTurnInput, toModelMessages } from "./chatMessages"
import {
	buildNewTopicChatPrompt,
	buildTeamChatPrompt,
	buildTopicChatPrompt,
	canSearchWebForTopic,
	toEditTopicBlock,
} from "./chatPrompts"
import { type CompletedChatStep, toChatReplyCompletion, toReplyParts } from "./chatReplyParts"
import { MAX_TURN_STEPS } from "./chatRetrievalLimits"
import { streamPodcastReply } from "./podcastReply"
import { type ChatContext, retrieveChatContext } from "./retrieve"
import { retrieveDocsBlock } from "./retrieveDocs"
import { retrieveTeamChatContext, type TeamChatContext } from "./retrieveTeam"
import { type SearchTotal, webSearchTool } from "./search"
import type { ChatTopicMemories } from "./searchTopicMemories"
import { checkTopicEditReplies } from "./topicEditReply"
import { watchTopicMemoryAccess } from "./topicMemoryAccess"

export { toStepsText } from "./chatReplyParts"
export { MAX_TURN_STEPS }

// the reply's token limit, bounding what one chat turn can spend on expensive output tokens
export const MAX_TURN_OUTPUT_TOKENS = 3000

// one part of a streamed reply: text as it arrives, or a tool call that returned
export type ChatReplyPart =
	| { type: "text"; text: string }
	| Extract<ChatReplyLine, { type: "speaker" }>
	| { type: "tool-result"; toolCall: ChatToolCall }

// what a reply wrote and cost, and on a podcast chat turn the host who answered it. a reply on a Security Topic also
// has its tokens' cost at the Security chat alias's prices
export type ChatReplyCompletion = {
	hasCheckedTopicReply?: boolean
	isReplyIncomplete?: boolean
	topicMemoryUsage?: ChatTopicMemories["usage"]
	text: string
	totalTokens: number
	searchCount: number
	toolCalls: ChatToolCall[]
	speaker?: PodcastEpisodeSpeaker
	securityChatSpend?: SecurityChatSpend
}

// the streamed reply plus its completion, resolved once the stream is fully read
export type ChatReplyStream = {
	shouldSkipLinkPreviews?: boolean
	checkAccess?: () => Promise<boolean>
	replyParts: AsyncIterable<ChatReplyPart>
	completion: Promise<ChatReplyCompletion>
}

/**
 * Streams one reply to a user's question about a topic, or null if the topic does not exist.
 */
export async function streamChatReply(chatTurnInput: ChatTurnInput): Promise<ChatReplyStream | null> {
	// catch a failed read or a template drift here
	let chatContext: ChatContext | TeamChatContext | NewTopicChatContext | null
	let chatPrompt: BuiltPrompt
	let securityChatPrices: ModelTokenPrices | null
	try {
		// return null when there is no topic or team to chat about
		chatContext = await retrieveReplyContext(chatTurnInput)
		if (!chatContext) {
			return null
		}
		chatPrompt = await buildReplyPrompt(chatTurnInput, chatContext)

		// a Security Topic's reply is priced before its call, so a reply whose cost cannot be charged never starts
		securityChatPrices = chatTurnInput.customerChat
			? null
			: await readSecurityChatPrices(toChatContextInspectionKind(chatContext))
	} catch (retrievalError) {
		// keep the chat contents out of error reports
		const privateModelError = toPrivateModelError(retrievalError)
		reportError(privateModelError, "chat", { topicId: chatTurnInput.topicId ?? chatTurnInput.teamId ?? "" })
		throw privateModelError
	}
	// Use the same privacy settings for typed and spoken answers. A Security Topic's reply runs on Claude Opus.
	const chatRetryLimit = toChatRetries(chatTurnInput)
	const canSearchWeb = "topicSettings" in chatContext ? canSearchWebForTopic(chatContext) : true
	const chatReplyModel = chatTurnInput.customerChat
		? customerChatModel(chatTurnInput.customerChat, "reply")
		: chatModel({
				litellmApiKey: chatTurnInput.litellmApiKey,
				inspectionKind: toChatContextInspectionKind(chatContext),
			})
	// a question asked from the podcast player is one structured call with no tools, whose speaker streams first
	if (chatTurnInput.podcastEpisodeChapter) {
		return {
			shouldSkipLinkPreviews: hasPrivateChatMaterial(chatTurnInput, chatContext),
			...streamPodcastReply({
				maxRetries: chatRetryLimit,
				model: chatReplyModel,
				system: chatPrompt.prompt,
				messages: toModelMessages(chatTurnInput.history, chatTurnInput.question, []),
				securityChatPrices,
			}),
		}
	}

	// the system prompt is interpolated with the conversation sent as real messages
	const webSearchTotal: SearchTotal = { count: 0 }
	const { topicMemories, isMeteredTopicChat, chatReplySignal, checkTopicMemoryAccess, currentFindings } =
		toTopicReplyContext(chatContext, chatTurnInput)
	const replyTransforms = toReplyTransforms(chatTurnInput, chatContext)
	const completedChatSteps: CompletedChatStep[] = []
	// restrict outgoing requests whenever the writer has private material
	const shouldRestrictWebSearch = hasPrivateChatMaterial(chatTurnInput, chatContext)
	const availableChatTools = toChatTools({
		chatTurnInput,
		canSearchWeb,
		webSearchTotal,
		topicMemories,
		checkTopicMemoryAccess,
		shouldRestrictWebSearch,
	})
	// one streamed completion
	const chatReplyStream = streamText({
		maxRetries: chatRetryLimit,
		abortSignal: chatReplySignal,
		prepareStep: isMeteredTopicChat
			? async ({ stepNumber: replyStepNumber }) => {
					if (checkTopicMemoryAccess && !(await checkTopicMemoryAccess())) {
						throw new Error("Topic access changed")
					}
					// reserve the last step for an answer
					if (replyStepNumber >= MAX_TURN_STEPS - 1) {
						return { toolChoice: "none" as const }
					}
					// Only the reader's own direct request may require a preview.
					const promptPreview =
						!chatTurnInput.customerChat &&
						toPromptPreviewChoice({
							chatQuestion: chatTurnInput.question,
							availableChatTools,
							replyStepNumber,
						})
					if (promptPreview) {
						return { toolChoice: promptPreview }
					}
					if (topicMemories && !topicMemories.canSearch()) {
						return {
							activeTools: Object.keys(availableChatTools).filter(
								(chatToolName) => chatToolName !== "searchTopicMemories",
							),
						}
					}
					return {}
				}
			: undefined,
		onStepFinish: (completedChatStep) => {
			completedChatSteps.push(completedChatStep)
		},
		model: chatReplyModel,
		system: chatPrompt.prompt,
		messages: toModelMessages(
			chatTurnInput.history,
			chatTurnInput.question,
			chatTurnInput.chatAttachments ?? [],
			chatTurnInput.serverToolCalls,
		),
		tools: availableChatTools,
		maxOutputTokens: MAX_TURN_OUTPUT_TOKENS,
		stopWhen: topicMemories
			? [stepCountIs(MAX_TURN_STEPS), topicMemories.canFinishHistory]
			: stepCountIs(MAX_TURN_STEPS),
		// a paragraph break between text a tool call separates, as the stored answer has it
		experimental_transform: replyTransforms.transforms,
		...PRIVATE_MODEL_STREAM_OPTIONS,
	})
	// the calls the server made before the reply
	const serverToolCalls = chatTurnInput.serverToolCalls ?? []

	// stops an early failure here from crashing the process. it's still handled properly further down
	const replyCompletion = toChatReplyCompletion({
		chatReplySignal,
		replyStream: chatReplyStream,
		isMeteredTopicChat,
		isSpoken: chatTurnInput.isSpoken ?? false,
		webSearchTotal,
		serverToolCalls,
		securityChatPrices,
		topicMemories,
		currentFindings,
		completedChatSteps,
	})
	replyCompletion.catch(() => {})
	return {
		replyParts: toReplyParts({
			modelStream: chatReplyStream.stream,
			serverToolCalls,
			topicMemories,
			checkAccess: checkTopicMemoryAccess,
			hasCheckedEditSentences: replyTransforms.hasCheckedEditSentences,
			completion: replyCompletion,
		}),
		completion: replyCompletion,
		shouldSkipLinkPreviews: shouldRestrictWebSearch,
		checkAccess: checkTopicMemoryAccess,
	}
}

// keep the live grant independent of retrieval when an edit resolves before writing
function toTopicReplyContext(
	chatContext: ChatContext | TeamChatContext | NewTopicChatContext,
	chatTurnInput: ChatTurnInput,
): {
	topicMemories: ChatTopicMemories | undefined
	isMeteredTopicChat: boolean
	chatReplySignal: AbortSignal | undefined
	checkTopicMemoryAccess: ChatTopicMemories["checkAccess"] | undefined
	currentFindings: ChatContext["findings"]
} {
	const topicMemories = "topicMemories" in chatContext ? chatContext.topicMemories : undefined
	const currentFindings = "topicSettings" in chatContext ? chatContext.findings : []
	topicMemories?.watchCurrentFindings(currentFindings)
	const isMeteredTopicChat = !!topicMemories || !!chatTurnInput.shouldReadTopicMemories
	const editAccess =
		isMeteredTopicChat && !topicMemories && chatTurnInput.topicId
			? watchTopicMemoryAccess(
					{ topicId: chatTurnInput.topicId, userId: chatTurnInput.userId, currentFindings },
					new Map(),
					chatTurnInput.chatTurnSignal,
				)
			: undefined
	// apply the same grant to the model, tools, delivery and storage
	return {
		topicMemories,
		isMeteredTopicChat,
		chatReplySignal: topicMemories?.signal ?? editAccess?.signal ?? chatTurnInput.chatTurnSignal,
		checkTopicMemoryAccess: topicMemories?.checkAccess ?? editAccess?.checkTopicMemoryAccess,
		currentFindings,
	}
}

// run the edit check before collecting steps for speech, history and the stored answer
function toReplyTransforms(
	chatTurnInput: ChatTurnInput,
	chatContext: ChatContext | TeamChatContext | NewTopicChatContext,
): { transforms: StreamTextTransform<ToolSet>[]; hasCheckedEditSentences: boolean } {
	const chatReplyTransforms = [breakTextAroundToolCalls()]
	const hasCheckedEditSentences = !!chatTurnInput.proposeTopicEditTool && "topicSettings" in chatContext
	if (chatTurnInput.newTopic) {
		chatReplyTransforms.unshift(
			checkTopicEditReplies(chatTurnInput.serverToolCalls ?? [], {
				newTopic: true,
				question: chatTurnInput.question,
				history: chatTurnInput.history,
				topicDraft: chatTurnInput.topicDraft,
			}),
		)
	} else if (hasCheckedEditSentences) {
		chatReplyTransforms.unshift(
			checkTopicEditReplies(chatTurnInput.serverToolCalls ?? [], {
				question: chatTurnInput.retrievalQuestion ?? chatTurnInput.question,
				history: chatTurnInput.history,
				topicSettings: chatContext.topicSettings,
			}),
		)
	}
	return { transforms: chatReplyTransforms, hasCheckedEditSentences }
}

// make one attempt for customer providers and override platform retries separately for Topic Memories
function toChatRetries(chatTurnInput: ChatTurnInput): number | undefined {
	return chatTurnInput.customerChat || chatTurnInput.shouldReadTopicMemories ? 0 : undefined
}

// the inspection kind of the Topic a reply reads, which picks its model. a team or new-topic chat reads no Topic
function toChatContextInspectionKind(
	chatContext: ChatContext | TeamChatContext | NewTopicChatContext,
): InspectionKind | null {
	return "inspectionKind" in chatContext ? (chatContext.inspectionKind ?? null) : null
}

/**
 * Puts a paragraph break between text a tool call separates, as a delta of the later text block, so the streamed
 * reply reads the way toStepsText stores it.
 */
export function breakTextAroundToolCalls(): StreamTextTransform<ToolSet> {
	return () => {
		// whether any text passed yet, and whether a tool call came after it with no text since
		let hasText = false
		let isBreakDue = false
		return new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
			transform(part, controller) {
				// mark a break due after a tool call that follows text
				if (part.type === "tool-call") {
					isBreakDue = hasText
				}
				// put the break at the front of the first text after that call
				if (part.type === "text-delta" && part.text !== "") {
					hasText = true
					// the break goes at the front of this delta
					if (isBreakDue) {
						isBreakDue = false
						controller.enqueue({ ...part, text: `\n\n${part.text}` })
						return
					}
				}
				controller.enqueue(part)
			},
		})
	}
}

// the new-topic chat's context, the docs alone. it has no topic material to read
type NewTopicChatContext = { docsBlock: string }

// what the reply reads: the topic's own material, every topic a team holds, or the docs alone for the new-topic chat.
// null for a topic or team that does not exist
async function retrieveReplyContext(
	chatTurnInput: ChatTurnInput,
): Promise<ChatContext | TeamChatContext | NewTopicChatContext | null> {
	if (chatTurnInput.newTopic) {
		return { docsBlock: await retrieveDocsBlock(chatTurnInput.question, chatTurnInput.litellmApiKey) }
	}
	if (chatTurnInput.teamId) {
		return retrieveTeamChatContext(
			chatTurnInput.teamId,
			chatTurnInput.retrievalQuestion ?? chatTurnInput.question,
			chatTurnInput.litellmApiKey,
		)
	}
	// retrieve the topic's context with its per-user reads
	return retrieveChatContext(
		chatTurnInput.topicId ?? "",
		chatTurnInput.retrievalQuestion ?? chatTurnInput.question,
		chatTurnInput.userId,
		// the owner flag scopes the topic's own attachments, and the keep flag the user's chat material
		chatTurnInput.isTopicOwner,
		{
			isCustomerPaid: !!chatTurnInput.customerChat,
			litellmApiKey: chatTurnInput.litellmApiKey,
			shouldIncludeAttachments: chatTurnInput.includeAttachments ?? true,
			chatTurnSignal: chatTurnInput.chatTurnSignal,
			onQuestionEmbeddingUsage: chatTurnInput.shouldReadTopicMemories
				? chatTurnInput.onQuestionEmbeddingUsage
				: undefined,
			shouldReadTopicMemories:
				chatTurnInput.shouldReadTopicMemories &&
				!chatTurnInput.serverToolCalls?.length &&
				!chatTurnInput.podcastEpisodeChapter &&
				!chatTurnInput.topicPost &&
				chatTurnInput.includeAttachments !== false,
		},
	)
}

// the system prompt over the context: the new-topic chat's own template, the team chat room's, or the topic's
async function buildReplyPrompt(
	chatTurnInput: ChatTurnInput,
	chatContext: ChatContext | TeamChatContext | NewTopicChatContext,
): Promise<BuiltPrompt> {
	const isSpokenChatTurn = chatTurnInput.isSpoken ?? false
	if (chatTurnInput.newTopic) {
		return buildNewTopicChatPrompt(
			chatContext.docsBlock,
			chatTurnInput.topicDraft,
			chatTurnInput.topicsRemaining,
			chatTurnInput.leaderTeams,
			{
				isSpoken: isSpokenChatTurn,
				proposalOutcome: chatTurnInput.proposalOutcome,
			},
		)
	}
	// retrieve every topic the team holds for the team chat room
	if (chatTurnInput.teamId) {
		return buildTeamChatPrompt(chatContext as TeamChatContext, { isSpoken: isSpokenChatTurn })
	}
	return buildTopicChatPrompt(chatContext as ChatContext, {
		editTopicBlock: await toEditTopicBlock(chatTurnInput),
		isSpoken: isSpokenChatTurn,
		podcastEpisodeChapter: chatTurnInput.podcastEpisodeChapter,
		topicPost: chatTurnInput.topicPost,
	})
}

// protect uploads, previously kept attachments and private details replayed through history
function hasPrivateChatMaterial(
	chatTurnInput: ChatTurnInput,
	chatContext: ChatContext | TeamChatContext | NewTopicChatContext,
): boolean {
	// include both uploaded and previously stored files
	return !!(
		chatTurnInput.shouldReadTopicMemories ||
		chatTurnInput.chatAttachments?.length ||
		chatTurnInput.history.length ||
		chatTurnInput.includeAttachments === false ||
		// protect material loaded by the server even on the first turn
		("topicSettings" in chatContext &&
			(chatContext.attachmentContext || chatContext.chatAttachmentContext || chatContext.topicMemories))
	)
}

type ChatToolsOptions = {
	chatTurnInput: ChatTurnInput
	canSearchWeb: boolean
	webSearchTotal: SearchTotal
	shouldRestrictWebSearch: boolean
	topicMemories?: ChatTopicMemories
	checkTopicMemoryAccess?: ChatTopicMemories["checkAccess"]
}

// authorize a room search against the poster's words alone, never the assembled transcript
function toChatTools({
	chatTurnInput,
	canSearchWeb,
	webSearchTotal,
	topicMemories,
	checkTopicMemoryAccess,
	shouldRestrictWebSearch,
}: ChatToolsOptions): ToolSet {
	const userQuestion =
		chatTurnInput.includeAttachments === false ? (chatTurnInput.retrievalQuestion ?? "") : chatTurnInput.question
	const canSendWebQuery = shouldRestrictWebSearch
		? async (webSearchQuery: string) => {
				// protect private attachments even on the first turn with no matching Topic Memories
				if (chatTurnInput.chatTurnSignal?.aborted || !webSearchQuery.trim() || !userQuestion.includes(webSearchQuery)) {
					return false
				}
				// refuse a revoked grant before dispatch
				return !checkTopicMemoryAccess || checkTopicMemoryAccess()
			}
		: undefined

	// assemble the tools available for this turn
	return {
		...(canSearchWeb ? { searchWeb: webSearchTool(webSearchTotal, canSendWebQuery) } : {}),
		...toAvailableTopicActions(chatTurnInput),
		...(chatTurnInput.suggestSourcesTool ? { suggestSources: chatTurnInput.suggestSourcesTool } : {}),
		...(chatTurnInput.proposeNewTopicTool ? { proposeNewTopic: chatTurnInput.proposeNewTopicTool } : {}),
		...chatTurnInput.tools,
		...(topicMemories ? { searchTopicMemories: topicMemories.searchTopicMemories } : {}),
	}
}

// match both short private confirmations and full save messages
function isSuccessfulTopicSave(serverToolCall: ChatToolCall, isPrivateTopicTurn: boolean): boolean {
	const savedTopicPattern = isPrivateTopicTurn ? /^(?:Saved|Removed|Added)\b/i : /^(?:Saved|Removed|Added) /i
	return TOPIC_SAVE_TOOL_NAMES.includes(serverToolCall.toolName) && savedTopicPattern.test(serverToolCall.output)
}

// Recognize a single instruction to revise the prompt for this Topic.
const DIRECT_PROMPT_EDIT =
	/^(?:(?:can|could|would) you )?(?:please )?(?:rewrite|revise|reword|change|update|replace) (?:the |this |my |our )?(?:topic(?:['’]s)? )?prompt (?:so (?:it(?:['’]s)?|that) |to |with |for |about )[^.!?\n]+[.!?]?$/i
const NEEDS_PROMPT_EDIT_REVIEW =
	/\b(?:if|unless|instead|maybe|before|after|without|whether|only|except|don't|don’t|not|another|new topic|separate topic|different topic|attachment|example|quote|quoted|search|compare|explain|summarize|findings?|also|then)\b|["“”\x60]/i

/**
 * Requires the preview tool for an explicit rewrite, only while the server offers it.
 */
export function toPromptPreviewChoice({
	chatQuestion,
	availableChatTools,
	replyStepNumber,
}: {
	chatQuestion: string
	availableChatTools: ToolSet
	replyStepNumber: number
}): { type: "tool"; toolName: typeof PROPOSE_TOPIC_EDIT_TOOL } | undefined {
	if (replyStepNumber !== 0 || !availableChatTools[PROPOSE_TOPIC_EDIT_TOOL]) {
		return
	}
	// Keep questions about a prompt and requests needing more context on the normal tool path.
	if (DIRECT_PROMPT_EDIT.test(chatQuestion.trim()) && !NEEDS_PROMPT_EDIT_REVIEW.test(chatQuestion)) {
		return { type: "tool", toolName: PROPOSE_TOPIC_EDIT_TOOL }
	}
}

// Separate a refusal from a request to replace the declined change with a different one.
function asksToKeepTopicSettings(readerReply: string): boolean {
	const wordsAfterDecline = readerReply.trim().replace(/^(?:no(?: thanks| thank you)?|nope)\b[,!.]?\s*/i, "")
	if (!wordsAfterDecline) {
		return !!readerReply.trim()
	}
	return /^(?:please )?(?:leave|keep) (?:it|things|everything|that|the [\p{L}-]+) (?:as is|as (?:it is|they are)|alone|unchanged|the same|(?:on|at) [\p{L}\d:-]+)[.!]?$/iu.test(
		wordsAfterDecline,
	)
}

/**
 * Keeps revisions available after a decline unless the reader asks to leave the Topic alone.
 */
export function toAvailableTopicActions({
	question: chatQuestion = "",
	retrievalQuestion: roomMemberQuestion,
	serverToolCalls = [],
	proposalOutcome,
	shouldReadTopicMemories = false,
	openNewTopicChatTool,
	proposeTopicEditTool,
	cancelTopicEditTool,
}: Pick<
	ChatTurnInput,
	| "serverToolCalls"
	| "openNewTopicChatTool"
	| "proposeTopicEditTool"
	| "cancelTopicEditTool"
	| "proposalOutcome"
	| "shouldReadTopicMemories"
	| "retrievalQuestion"
> & { question?: string }): ToolSet {
	if (serverToolCalls.some((serverToolCall) => isSuccessfulTopicSave(serverToolCall, shouldReadTopicMemories))) {
		return {}
	}
	// Keep a declined edit off the card when the reader wants the current settings.
	const hasDeclinedEdit = serverToolCalls.some((serverToolCall) => serverToolCall.toolName === CANCEL_TOPIC_EDIT_TOOL)
	const shouldKeepSettings =
		hasDeclinedEdit && asksToKeepTopicSettings(toWordsWithoutModelMention(roomMemberQuestion ?? chatQuestion))
	const hasClearedPreview = !!proposalOutcome || hasDeclinedEdit
	return {
		...(openNewTopicChatTool ? { openNewTopicChat: openNewTopicChatTool } : {}),
		...(proposeTopicEditTool && !shouldKeepSettings ? { proposeTopicEdit: proposeTopicEditTool } : {}),
		...(cancelTopicEditTool && !hasClearedPreview ? { cancelTopicEdit: cancelTopicEditTool } : {}),
	}
}
