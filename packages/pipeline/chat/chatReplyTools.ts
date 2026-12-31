import { toWordsWithoutModelMention } from "@carlnotes/contracts/chatMentions"
import { CANCEL_TOPIC_EDIT_TOOL, PROPOSE_TOPIC_EDIT_TOOL, TOPIC_SAVE_TOOL_NAMES } from "@carlnotes/contracts/chatTurns"
import type { ChatToolCall } from "@carlnotes/contracts/payloads"
import type { ToolSet } from "ai"
import type { ChatTurnInput } from "./chatMessages"
import { type SearchTotal, webSearchTool } from "./search"
import type { ChatTopicMemories } from "./searchTopicMemories"

type ChatToolsOptions = {
	chatTurnInput: ChatTurnInput
	canSearchWeb: boolean
	webSearchTotal: SearchTotal
	shouldRestrictWebSearch: boolean
	topicMemories?: ChatTopicMemories
	checkTopicMemoryAccess?: ChatTopicMemories["checkAccess"]
}

// authorize a room search against the poster's words alone, never the assembled transcript
export function toChatTools({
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

// Offer a preview for an unambiguous schedule change or named feed removal.
const DIRECT_SCHEDULE_CHANGE =
	/^(?:(?:can|could|would) (?:this|it|this topic|my topic) (?:brew|scan)|(?:please )?(?:switch|set|change) (?:my |the |this )?(?:topic|schedule|brew|frequency) to) (?:daily|weekly|monthly|every (?:day|week|month))(?: instead of (?:daily|weekly|monthly|(?:on )?(?:mon|tues|wednes|thurs|fri|satur|sun)days?))?[.!?]?$/i
const DIRECT_FEED_REMOVAL =
	/^(?:please )?(?:drop|remove|delete) (?:the |my )?[\p{L}\d.-]+ (?:rss )?(?:feed|source)(?:, [^.!?\n]+)?[.!]?$/iu

/** Require a preview on the first step of a direct request whenever the server offers one. */
export function toTopicEditPreviewChoice({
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
	const request = chatQuestion.trim()
	const directEdit = DIRECT_PROMPT_EDIT.test(request) || DIRECT_FEED_REMOVAL.test(request)
	// Treat a question about capabilities as a question unless it contrasts two schedules.
	const scheduleChange =
		DIRECT_SCHEDULE_CHANGE.test(request) && (!/^(can|could|would) /i.test(request) || / instead of /i.test(request))
	if (scheduleChange || (directEdit && !NEEDS_PROMPT_EDIT_REVIEW.test(request))) {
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
