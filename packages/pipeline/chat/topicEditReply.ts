import { toWordsWithoutModelMention } from "@carlnotes/contracts/chatMentions"
import { CANCEL_TOPIC_EDIT_TOOL, TOPIC_SAVE_TOOL_NAMES, toStandingTopicEditCall } from "@carlnotes/contracts/chatTurns"
import { frequencies, visibilities } from "@carlnotes/contracts/enums"
import type { ChatHistoryTurn, ChatToolCall } from "@carlnotes/contracts/payloads"
import type { StreamTextTransform, TextStreamPart, ToolSet } from "ai"
import { createDraftClaimCheck, type TopicDraftEditContext } from "./draftEditReply"
import type { TopicSettings } from "./retrieve"

type TopicEditContext = {
	question: string
	history: ChatHistoryTurn[]
	topicSettings: Pick<TopicSettings, "frequency" | "visibility">
}

// require a direct object immediately after Carl's action
const FIRST_PERSON_TOPIC_EDIT =
	/^(?:(?:yes|sure|ok(?:ay)?|done)[,!:—– -]+)?i(?:'ve| have)?(?: just| already| now| successfully| also)* (?:saved|changed|updated|set|switched|made|renamed|added|removed|deleted|applied|enabled|disabled|turned|moved|scheduled|rewritten|rewrote|replaced|adjusted|raised|lowered|increased|reduced|dropped|paused|resumed|configured) (.+)$/
const TOPIC_EDIT_TARGET =
	/^(?:(?:the|this|your|an?) )?(?:topic(?:'s)?(?: (?:prompt|settings?|name|title|visibility|schedule|frequency|tags?))?|settings?|changes?|edits?|schedule|brew(?: schedule| frequency)?|frequency|time zone|prompt|tags?|visibility|(?:rss )?(?:sources?|feeds?)|(?:finding|findings) limit)(?=$|[.,!]| (?:to|from|for|on|and|as|at|in your topic|in this topic|public|private|daily|weekly|now)\b)/
const TOPIC_EDIT_REQUEST =
	/^(?:(?:please|can you|could you|would you|can we|could we|let's|i want you to) )*(?:save|apply|change|switch|make|update|set|move|keep|limit|add|remove|drop|rename|edit|rewrite|replace|adjust|raise|lower|turn)\b/
// preserve list formatting across sentence and stream boundaries
const LIST_MARKER = /(?:[-*+•]|\d+[.)])[ \t]+/
const LEADING_LIST_MARKER = new RegExp(`^(?:${LIST_MARKER.source}|\\d+\\.$)`)
const SENTENCE_BOUNDARY = new RegExp(`[.!?](?=\\s)|[。！？]|\\r?\\n(?=\\r?\\n|[ \\t]*${LIST_MARKER.source})`, "g")

// check the reader’s request and any preview awaiting confirmation
function requestsTopicEdit({ question, history }: TopicEditContext | TopicDraftEditContext): boolean {
	const readerRequest = toWordsWithoutModelMention(question).trim().toLowerCase()
	if (
		TOPIC_EDIT_REQUEST.test(readerRequest) &&
		/\b(?:topic|settings?|source|feed|prompt|schedule|brew|frequency|daily|weekly|findings|tags?|visibility|public|private|it|changes?)\b/.test(
			readerRequest,
		)
	) {
		return true
	}
	// short confirmations refer to the last standing preview
	return (
		/^(?:yes|do it|save|go ahead|apply)(?: please)?[.!]?$/.test(readerRequest) &&
		!!toStandingTopicEditCall(history.at(-1)?.toolCalls ?? [])
	)
}

// use only successful saves when the reader asks about a previous change
function toEarlierTopicSaves({ question, history }: TopicEditContext): ChatToolCall[] {
	if (!/\b(?:did you|have you|was it|is it|already|earlier|previously|last time)\b/i.test(question)) {
		return []
	}
	return history
		.flatMap((turn) => turn.toolCalls ?? [])
		.filter((call) => TOPIC_SAVE_TOOL_NAMES.includes(call.toolName) && /^(?:Saved|Removed|Added) /i.test(call.output))
}

// match a prior save to the specific action being reported
function reportsEarlierTopicSave(
	normalizedSentence: string,
	editTarget: string,
	claimedSetting: string | undefined,
	earlierTopicSaves: ChatToolCall[],
): boolean {
	if (!earlierTopicSaves.length || /\b(?:just|now)\b/.test(normalizedSentence)) {
		return false
	}
	if (/\bprompt\b/.test(editTarget)) {
		return earlierTopicSaves.some((call) => call.toolName === "updateTopicPrompt")
	}
	// keep additions distinct from removals
	if (/\b(?:sources?|feeds?)\b/.test(editTarget)) {
		const sourceToolName = /\b(?:removed|deleted|dropped)\b/.test(normalizedSentence) ? "removeSource" : "addSource"
		return earlierTopicSaves.some((call) => call.toolName === sourceToolName)
	}
	// compare the previous setting even if the Topic has since changed
	return earlierTopicSaves.some(({ toolName, input }) => {
		if (toolName !== "updateTopicFields" || !input || typeof input !== "object") {
			return false
		}
		// accept a report of the save itself when it names no new value
		if (!claimedSetting) {
			return true
		}
		// match the named value to the saved field
		return (
			("frequency" in input && input.frequency === claimedSetting) ||
			("visibility" in input && input.visibility === claimedSetting)
		)
	})
}

// compare a claimed schedule or visibility against the Topic the reader can see
function matchesCurrentTopicSetting(
	settingValue: string,
	settings: TopicEditContext["topicSettings"],
): boolean | undefined {
	if (frequencies.some((frequency) => frequency === settingValue)) {
		return settings.frequency === settingValue
	}
	// use the visibility field only for a known visibility
	if (visibilities.some((visibility) => visibility === settingValue)) {
		return settings.visibility === settingValue
	}
	return undefined
}

function toTopicEditTarget(normalizedSentence: string, isEditRequest: boolean): string | undefined {
	// skip reports about earlier work or a different product
	const editTarget = normalizedSentence.match(FIRST_PERSON_TOPIC_EDIT)?.[1]
	if (
		!editTarget ||
		/\b(?:for|on|from) (?!you\b|(?:this|your|the) topic\b|\w+ to )/.test(editTarget) ||
		/\b(?:yesterday|last (?:week|month|year)|earlier|previously|ago|in (?:the )?release|api|changelog)\b/.test(
			editTarget,
		)
	) {
		return undefined
	}
	// require a reader request to resolve a reference with no Topic object
	if (!isEditRequest && /^(?:the |your )?(?:settings?|changes?|edits?)\b/.test(editTarget)) {
		return undefined
	}
	// exclude edits whose destination is another document or product
	if (/\b(?:feeds?|sources?) to (?!(?:(?:your|this|the) )?topic\b)/.test(editTarget)) {
		return undefined
	}
	return editTarget
}

// distinguish a claimed change from a description of the current Topic
function claimsTopicSave(
	normalizedSentence: string,
	settings: TopicEditContext["topicSettings"],
	isEditRequest: boolean,
	earlierTopicSaves: ChatToolCall[],
): boolean {
	const claimedTopicState = normalizedSentence.match(/^(?:your|this|the) topic(?: is|'s) now (\w+)[.!]?$/)
	if (claimedTopicState?.[1]) {
		return matchesCurrentTopicSetting(claimedTopicState[1], settings) === false
	}

	// check only the object of Carl's own recent action
	const editTarget = toTopicEditTarget(normalizedSentence, isEditRequest)
	if (!editTarget) {
		return false
	}
	// keep a report of a value the reader can already see
	const claimedSetting = editTarget.match(/(?:^| )(\w+)(?: for you)?[.!]?$/)?.[1]
	const matchesCurrentSetting = claimedSetting ? matchesCurrentTopicSetting(claimedSetting, settings) : undefined
	if (!isEditRequest && matchesCurrentSetting === undefined && /^(?:the |a )?topic to /.test(editTarget)) {
		return false
	}
	// keep a matching previous change even when its value is no longer current
	if (
		matchesCurrentSetting === true ||
		reportsEarlierTopicSave(
			normalizedSentence,
			editTarget,
			matchesCurrentSetting === undefined ? undefined : claimedSetting,
			earlierTopicSaves,
		)
	) {
		return false
	}
	// resolve “it” only when the current request or earlier saves identify the Topic
	return (
		TOPIC_EDIT_TARGET.test(editTarget) ||
		((isEditRequest || earlierTopicSaves.length > 0) &&
			matchesCurrentSetting === false &&
			/^it (?:to )?/.test(editTarget))
	)
}

/**
 * Checks claims of a new edit against server results, earlier saves and current settings.
 */
export function createTopicEditReplyCheck(
	serverToolCalls: ChatToolCall[],
	context: TopicEditContext | TopicDraftEditContext,
) {
	const isEditCancelled = serverToolCalls.some((call) => call.toolName === CANCEL_TOPIC_EDIT_TOOL)
	const currentSaveMessages = serverToolCalls
		.filter((call) => TOPIC_SAVE_TOOL_NAMES.includes(call.toolName))
		// keep a Source URL out of the shared transcript and its link previews
		.map((call) =>
			call.output
				.replace(/https?:\/\/\S+/gi, (url) => (url.endsWith(".") ? "that link." : "that link"))
				.replace(/[\r\n]+/g, " ")
				.replace(/([\\`*_[\]<>])/g, "\\$1"),
		)
	const saveCorrection = currentSaveMessages.join(" ") || "I didn’t save any changes to this topic."
	let hasCorrectedSave = false
	let pendingSentence = ""
	let boundarySearchStart = 0

	// resolve bare acknowledgments against the reader’s page and request
	const isDraft = "newTopic" in context
	const checkDraftClaim = isDraft ? createDraftClaimCheck(serverToolCalls, context) : undefined
	const isEditRequest =
		requestsTopicEdit(context) ||
		(isDraft &&
			TOPIC_EDIT_REQUEST.test(context.question.toLowerCase()) &&
			/\b(?:draft|title|podcast|team)\b/i.test(context.question))
	// keep cancellation and prior Topic saves separate from draft edits
	const canAcknowledgeEdit = isEditRequest && !isEditCancelled
	const pendingPreview = !isDraft && toStandingTopicEditCall(context.history.at(-1)?.toolCalls ?? [])
	const earlierTopicSaves = currentSaveMessages.length || isDraft ? [] : toEarlierTopicSaves(context)
	let isListLine = false

	function checkSaveConfirmation(sentence: string, normalizedSentence: string): string {
		// keep an explanation after an unsupported answer to an edit request
		if (canAcknowledgeEdit && !currentSaveMessages.length) {
			return sentence.replace(
				/^(\s*)(?:done|saved)\s*[,—–:!-]+\s*(\S)/i,
				(_, leadingSpace: string, firstLetter: string) =>
					`${leadingSpace + saveCorrection} ${firstLetter.toUpperCase()}`,
			)
		}
		// suppress duplicate confirmations after reporting the server result
		return hasCorrectedSave && currentSaveMessages.length && /^it's saved[.!]?$/.test(normalizedSentence)
			? ""
			: sentence
	}

	function checkSentence(sentence: string): string {
		// keep every sentence in the same list item intact
		isListLine = LEADING_LIST_MARKER.test(sentence.trimStart()) || (isListLine && !sentence.includes("\n"))
		if (isListLine) {
			return sentence
		}

		// strip Markdown emphasis only for recognition
		const normalizedSentence = sentence
			.toLowerCase()
			.replace(/[*_\x60]/g, "")
			.replaceAll("’", "'")
			.replace(/\s+/g, " ")
			.trim()
		// use the same sentence boundaries and list protection for a draft
		if (checkDraftClaim) {
			return checkDraftClaim(
				sentence,
				normalizedSentence,
				toTopicEditTarget(normalizedSentence, isEditRequest),
				isEditRequest,
			)
		}
		// require a direct request for a bare acknowledgment
		const isConfirmation = canAcknowledgeEdit && /^(?:done|saved)[!.]?$/.test(normalizedSentence)
		const claimedSave =
			"topicSettings" in context &&
			claimsTopicSave(normalizedSentence, context.topicSettings, isEditRequest, earlierTopicSaves)
		// A pending preview alone cannot confirm a fresh save, even after reading a Finding.
		const claimsPreviewSaved =
			pendingPreview &&
			/^(?:the |your |this )?(?:(?:finding |findings )?(?:limit|schedule|frequency|visibility|prompt|source) )?(?:change|edit|proposal|update) (?:is|was|has been) (?:(?:now |just )saved|saved (?:now|just now))(?=[,!.]|$)/.test(
				normalizedSentence,
			)
		if (!isConfirmation && !claimedSave && !claimsPreviewSaved) {
			return checkSaveConfirmation(sentence, normalizedSentence)
		}
		// report the actual outcome only once
		if (hasCorrectedSave) {
			return ""
		}
		hasCorrectedSave = true
		return (sentence.match(/^\s*/)?.[0] ?? "") + saveCorrection
	}

	return (replyChunk: string, isComplete = true): string => {
		// wait for the next word after a soft line break, but stream paragraphs and lists
		const sentenceBoundaries = new RegExp(SENTENCE_BOUNDARY)
		// include an unfinished list marker or punctuation from the preceding chunk
		sentenceBoundaries.lastIndex = boundarySearchStart
		pendingSentence += replyChunk
		let checkedText = ""
		let sentenceStart = 0
		for (const match of pendingSentence.matchAll(sentenceBoundaries)) {
			// keep the line break with the following paragraph
			const sentenceEnd = match.index + (match[0].endsWith("\n") ? 0 : 1)
			checkedText += checkSentence(pendingSentence.slice(sentenceStart, sentenceEnd))
			sentenceStart = sentenceEnd
		}
		// preserve a partial sentence across model deltas
		const partialLineBreak = pendingSentence
			.slice(boundarySearchStart)
			.match(/\r?\n(?:\r|[ \t]*(?:[-*+•]|\d+[.)]?)?)?$/)?.[0]
		pendingSentence = pendingSentence.slice(sentenceStart)
		boundarySearchStart = Math.max(0, pendingSentence.length - (partialLineBreak?.length ?? 1))
		// flush the last sentence before another step can start
		if (isComplete) {
			checkedText += checkSentence(pendingSentence)
			pendingSentence = ""
			boundarySearchStart = 0
		}
		return checkedText
	}
}

/**
 * Checks streamed text before it reaches speech and the transcript.
 */
export function checkTopicEditReplies(
	serverToolCalls: ChatToolCall[],
	context: TopicEditContext | TopicDraftEditContext,
): StreamTextTransform<ToolSet> {
	return () => {
		// include draft writes that finish after the stream starts
		const completedToolCalls = [...serverToolCalls]
		const draftToolCalls = "newTopic" in context ? completedToolCalls : undefined
		const checkTopicEditReply = createTopicEditReplyCheck(completedToolCalls, context)
		return new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
			transform(part, controller) {
				// count only completed draft writes before the next step speaks
				recordDraftToolResult(part, draftToolCalls)
				// emit only complete sentences while text is still arriving
				if (part.type === "text-delta") {
					const checkedText = checkTopicEditReply(part.text, false)
					if (checkedText) {
						controller.enqueue({ ...part, text: checkedText })
					}
					return
				}
				// flush before the next tool or step
				if (part.type === "text-end") {
					const checkedText = checkTopicEditReply("")
					if (checkedText) {
						controller.enqueue({ type: "text-delta", id: part.id, text: checkedText })
					}
				}
				controller.enqueue(part)
			},
		})
	}
}

function recordDraftToolResult(part: TextStreamPart<ToolSet>, completedToolCalls: ChatToolCall[] | undefined): void {
	// keep final results in stream order so a later edit cannot justify earlier speech
	if (!completedToolCalls || part.type !== "tool-result" || part.preliminary || typeof part.output !== "string") {
		return
	}
	if (part.toolName === "draftTopic" || part.toolName === "createTopic") {
		completedToolCalls.push({ toolName: part.toolName, input: part.input, output: part.output })
	}
}
