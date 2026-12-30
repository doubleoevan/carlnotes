import { visitAction } from "../lib/visitActions"
// the chat panel's conversation state, owned by one hook so the panel components stay pure view

import { showClientError } from "@carlnotes/client/apiClient"
import { type ChatPage, type ChatSendResult, sendChatTurn, sendClearChat } from "@carlnotes/client/chatClient"
import { type SpokenQuestionTimings, toVoiceChatPage } from "@carlnotes/client/voiceClient"
import type { KeptChatAttachment } from "@carlnotes/contracts/chat"
import { toPodcastEpisodeNoteParts, withoutAttachmentNote } from "@carlnotes/contracts/chatQuestionNotes"
import type { ChatAttachment, VoiceChatPage } from "@carlnotes/contracts/payloads"
import { EMPTY_TOPIC_DRAFT, type TopicDraft } from "@carlnotes/contracts/topicPayloads"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { toChatHistoryTurns } from "../lib/chatHistoryTurns"
import {
	type ChatTurn,
	replaceChatTurn,
	toFinishedChatTurns,
	toKeptAttachmentPlaceholders,
	toSentChatTurn,
	upsertChatTurn,
	withoutChatTurn,
} from "../lib/chatTurns"
import { applyTopicChatToolCalls } from "../lib/topicChatToolCalls"
import { setChatId, toCurrentChatGuard } from "../stores/chatConversationStore"
import { subscribeToPodcastEpisodeQuestionChatTurn } from "../stores/podcastEpisodeQuestionStore"
import { stopSpokenAnswerKey, toSpokenAnswerState } from "../stores/spokenAnswerStore"
import { toPrivateChatStreamedSpokenAnswer } from "../stores/streamedSpokenAnswer"
import { type ChatConversationGates, useChatConversationLoad } from "./useChatConversationLoad"
import { type EditableTopicDraft, useEditableTopicDraft } from "./useEditableTopicDraft"

// how a question is sent: typed, or spoken with the timings its spoken question event reports
type QuestionSendOptions = {
	isSpoken?: boolean
	spokenQuestionTimings?: SpokenQuestionTimings
}

// everything the panel needs: the conversation, the question with its attachments, the gates, and the actions
export type TopicChat = ChatConversationGates & {
	chatTurns: ChatTurn[]
	question: string
	setQuestion: (value: string) => void
	// the question's attachments: files selected or dropped in, images pasted, and long copy pastes turned into chips
	attachments: ChatAttachment[]
	// what this user already keeps for the topic, and the delete attachment handler that frees a slot
	keptAttachments: KeptChatAttachment[]
	// the topic being edited with carl, previewing what he proposed, or null when no edit is under way
	editableTopicDraft: EditableTopicDraft | null
	// carl's topic draft and the files waiting for the topic
	topicDraft: TopicDraft
	isStreaming: boolean
	// the latest suggested reply the stream sent, for the chat turn it followed
	receivedSuggestedReply: ReceivedSuggestedReply | null
	// the page the mic and the play buttons name, null while voice is off
	voiceChatPage: VoiceChatPage | null
	// send streams the question's reply, a retry's or a spoken transcript's in place of the draft, and stop cuts
	// it keeping whatever arrived
	send: (questionText?: string, options?: QuestionSendOptions) => Promise<void>
	stop: () => void
	clear: () => Promise<boolean>
}

// a suggested reply as the stream sent it: the chat turn it followed, its text, and whether the account and the
// conversation it arrived in are still the ones on screen
export type ReceivedSuggestedReply = { spokenAnswerKey: string; text: string; isCurrentChat: () => boolean }

// adapters keep files, speech, and navigation with the app that provides them
type ChatAttachmentState = {
	attachments: ChatAttachment[]
	keptAttachments: KeptChatAttachment[]
	setKeptAttachments: React.Dispatch<React.SetStateAction<KeptChatAttachment[]>>
	clearDraft: () => void
	// whether the history previews a sent image or video, which keeps its data url on the sent chat turn
	isSentMediaPreviewed?: boolean
}
// the topic draft the new-topic chat fills, and how it opens the created topic
type ChatTopicDraftState = {
	topicDraft: TopicDraft
	setTopicDraft: React.Dispatch<React.SetStateAction<TopicDraft>>
	openCreatedTopic: (topicId: string) => Promise<void>
	resetTopicDraft: () => void
}
// the chat page, the app's attachment state and topic draft state, and the notice the app shows its own way
type UseTopicChatOptions = {
	page: ChatPage
	attachmentState?: ChatAttachmentState
	draftState?: ChatTopicDraftState
	onNotice?: (message: string) => void
}

/**
 * Manages loading, sending, streaming, stopping, and clearing a private conversation.
 */
export function useTopicChat({
	page: chatPage,
	attachmentState,
	draftState,
	onNotice = showClientError,
}: UseTopicChatOptions): TopicChat {
	// provide text-only defaults for attachments and Topic drafts
	const [localKeptAttachments, setLocalKeptAttachments] = useState<KeptChatAttachment[]>([])
	const [localTopicDraft, setLocalTopicDraft] = useState<TopicDraft>(EMPTY_TOPIC_DRAFT)
	const {
		attachments: draftAttachments = [],
		keptAttachments = localKeptAttachments,
		setKeptAttachments = setLocalKeptAttachments,
		clearDraft = () => {},
		isSentMediaPreviewed = true,
	} = attachmentState ?? {}
	const {
		topicDraft = localTopicDraft,
		setTopicDraft = setLocalTopicDraft,
		openCreatedTopic = async () => {},
		resetTopicDraft = () => setLocalTopicDraft(EMPTY_TOPIC_DRAFT),
	} = draftState ?? {}

	const [chatTurns, setChatTurns] = useState<ChatTurn[]>([])
	const [draftQuestion, setDraftQuestion] = useState("")
	// let an older preview poll stop audio from any page loaded before access ended
	const visibleChatTurnsRef = useRef(chatTurns)
	useLayoutEffect(() => {
		visibleChatTurnsRef.current = chatTurns
	}, [chatTurns])

	// whether a chat turn is streaming, and the controller that stops it
	const [isChatReplyStreaming, setIsChatReplyStreaming] = useState(false)
	// the suggested reply the last finished chat turn's stream sent
	const [receivedSuggestedReply, setReceivedSuggestedReply] = useState<ReceivedSuggestedReply | null>(null)
	// the chat turn sent last, whose suggestion alone is kept, so an earlier turn's late one never replaces it
	const latestSentChatTurnKeyRef = useRef<string | null>(null)
	const chatReplyAbortRef = useRef<AbortController | null>(null)
	// the spoken answer key of the reply being spoken as it streams, which the panel's unmount stops
	const streamingSpokenAnswerKeyRef = useRef<string | null>(null)
	// whether to open the new-topic chat once the reply ends
	const shouldOpenNewTopicChatRef = useRef(false)
	// whether a topic was created, which ends this conversation once the reply and its save are done
	const isTopicCreatedRef = useRef(false)
	// whether the conversation on screen was cleared on the server, so the next question starts a new one here too
	const [isConversationEnded, setIsConversationEnded] = useState(false)
	// the topic this chat may edit
	const editableTopicDraft = useEditableTopicDraft(chatPage.topicId ?? null)
	// the stored conversation, and the gates that its load resolves
	const { startLinkPreviewRefresh, hasLostChatAccess, ...chatConversationGates } = useChatConversationLoad({
		page: chatPage,
		setChatTurns,
		setTopicDraft,
		setKeptAttachments,
		onAccessLost: () => {
			// stop the live turn and discard late suggestions for the revoked conversation
			chatReplyAbortRef.current?.abort()
			chatReplyAbortRef.current = null
			setIsChatReplyStreaming(false)
			setReceivedSuggestedReply(null)
			// audio can still be playing after the final text is saved
			const latestSpokenAnswerKey = latestSentChatTurnKeyRef.current
			latestSentChatTurnKeyRef.current = null
			const playingChatTurn = visibleChatTurnsRef.current.find(
				(chatTurn) => toSpokenAnswerState(chatTurn.spokenAnswerKey) !== "idle",
			)
			const revokedSpokenAnswerKey = playingChatTurn?.spokenAnswerKey ?? latestSpokenAnswerKey
			if (revokedSpokenAnswerKey && toSpokenAnswerState(revokedSpokenAnswerKey) !== "idle") {
				stopSpokenAnswerKey(revokedSpokenAnswerKey)
			}
		},
		onLoadError: onNotice,
	})
	// the page the voice routes name, once the load says voice is on
	const voiceChatPage = chatConversationGates.isVoiceChatConfigured ? toVoiceChatPage(chatPage) : null

	// a question asked from the podcast player about this topic shows here as it streams, without speaking it again, and
	// leaves if a stop before any text drops it
	useEffect(() => {
		if (hasLostChatAccess || chatPage.topicId === undefined) {
			return
		}
		return subscribeToPodcastEpisodeQuestionChatTurn(
			chatPage.topicId,
			({ chatTurn, isDropped: isPodcastChatTurnDropped }) =>
				setChatTurns((previousChatTurns) =>
					isPodcastChatTurnDropped
						? withoutChatTurn(previousChatTurns, chatTurn.spokenAnswerKey)
						: upsertChatTurn(previousChatTurns, chatTurn),
				),
		)
	}, [chatPage.topicId, hasLostChatAccess])

	// another page's conversation holds none of this page's suggestion
	// biome-ignore lint/correctness/useExhaustiveDependencies: the page's ids identify the conversation
	useEffect(() => {
		setReceivedSuggestedReply(null)
		latestSentChatTurnKeyRef.current = null
	}, [chatPage.topicId, chatPage.teamId, chatPage.newTopic, chatPage.topicPost?.id])

	// stop the streamed spoken answer on unmount
	useEffect(
		() => () => {
			if (streamingSpokenAnswerKeyRef.current) {
				stopSpokenAnswerKey(streamingSpokenAnswerKeyRef.current)
			}
		},
		[],
	)

	// whether a send may go: something to send and no reply streaming. a retry with only attachments to resend says why
	type CanSendChatTurnOptions = { askedQuestion: string; sendableAttachmentCount: number; isChatTurnRetry: boolean }
	function canSendChatTurn({
		askedQuestion,
		sendableAttachmentCount,
		isChatTurnRetry,
	}: CanSendChatTurnOptions): boolean {
		// nothing sends while a reply streams
		if (isChatReplyStreaming || chatReplyAbortRef.current) {
			return false
		}
		// or before the conversation loads and allows chatting
		const { isLoaded: isChatHistoryLoaded, canChat, hasLoadFailed: hasChatHistoryLoadFailed } = chatConversationGates
		if (!isChatHistoryLoaded || !canChat || hasChatHistoryLoadFailed) {
			return false
		}
		// send when there is something to send
		if (askedQuestion || sendableAttachmentCount > 0) {
			return true
		}
		// say why a retry with nothing left to resend stops
		if (isChatTurnRetry) {
			onNotice("That turn sent attachments alone. Attach the files again to re-ask.")
		}
		return false
	}

	// send the user question, appending the reply to its own chat turn as each chunk arrives
	async function sendChatQuestion(questionText?: string, questionSendOptions: QuestionSendOptions = {}): Promise<void> {
		const { isSpoken: isSpokenQuestion = false } = questionSendOptions

		// a retry re-asks a finished chat turn's question, stripped of its notes. a spoken transcript is a new question,
		// sent instead of the draft
		const isChatTurnRetry = questionText !== undefined && !isSpokenQuestion
		const askedQuestion = toAskedQuestion(questionText ?? draftQuestion)

		// a chat turn may be attachments alone, but a retry does not resend attachments and needs its question. a spoken
		// question sends its transcript alone and leaves the draft and its attachments in the composer
		const isDraftSent = questionText === undefined
		const sendableAttachmentCount = isDraftSent ? draftAttachments.length : 0
		if (!canSendChatTurn({ askedQuestion, sendableAttachmentCount, isChatTurnRetry })) {
			return
		}
		// a created topic already cleared this conversation on the server, so the next question sends none of it
		const chatHistoryTurns = isConversationEnded ? [] : toChatHistoryTurns(chatTurns)

		// a send of the draft posts its attachments and clears the composer
		const sentAttachments = isDraftSent ? takeDraftAttachments() : []
		// show the question, on its own if the conversation before it ended with the topic it made
		const sentChatTurn = toSentChatTurn({
			question: askedQuestion,
			attachments: sentAttachments,
			isMediaPreviewed: isSentMediaPreviewed,
			// a question asked from a Topic Post's page shows the post's tag at once
			topicPost: chatPage.topicPost,
		})
		setChatTurns((previousChatTurns) => [...(isConversationEnded ? [] : previousChatTurns), sentChatTurn])
		// this question is the new conversation, so the next one keeps it. clear the last suggestion
		setIsConversationEnded(false)
		setIsChatReplyStreaming(true)
		setReceivedSuggestedReply(null)
		latestSentChatTurnKeyRef.current = sentChatTurn.spokenAnswerKey

		// a spoken question's reply is spoken as it streams, and keeps the whole answer to split it
		const streamedSpokenAnswer = toPrivateChatStreamedSpokenAnswer({
			spokenAnswerKey: sentChatTurn.spokenAnswerKey,
			voiceChatPage,
			...questionSendOptions,
		})
		let streamedAnswer = ""
		streamingSpokenAnswerKeyRef.current = streamedSpokenAnswer ? sentChatTurn.spokenAnswerKey : null

		// stream under a fresh abort controller, so the stop button can cut this chat turn and only this chat turn
		const isCurrentChat = toCurrentChatGuard()
		const chatReplyController = new AbortController()
		chatReplyAbortRef.current = chatReplyController

		// the reply's end frees the composer while the stream reads on for the suggestion. a stream with no end frees it
		// once it closes. either way the chat turn finishes once
		let isSendFinished = false
		const finishSendOnce = (chatSendResult: ChatSendResult): void => {
			if (isSendFinished) {
				return
			}
			// the stop button lets go of this stream
			isSendFinished = true
			if (chatReplyAbortRef.current !== chatReplyController) {
				return
			}
			chatReplyAbortRef.current = null
			// the spoken answer and the chat turn finish
			streamingSpokenAnswerKeyRef.current = null
			streamedSpokenAnswer?.finish(streamedAnswer, chatReplyController.signal.aborted ? "stopped" : chatSendResult)
			finishSend({ spokenAnswerKey: sentChatTurn.spokenAnswerKey, chatSendResult, isCurrentChat })
		}

		// A cancelled fetch can still deliver lines buffered by the client.
		const canReceiveChatReply = (): boolean => !isSendFinished && !chatReplyController.signal.aborted && isCurrentChat()

		// send, with each line's handler
		const chatSendResult = await sendChatTurn({
			page: chatPage,
			question: askedQuestion,
			history: chatHistoryTurns,
			attachments: sentAttachments,
			onChunk: (answerChunk) => {
				if (!canReceiveChatReply()) {
					return
				}
				streamedAnswer += answerChunk
				streamedSpokenAnswer?.appendChunk(streamedAnswer)
				setChatTurns((previousChatTurns) =>
					replaceChatTurn(previousChatTurns, sentChatTurn.spokenAnswerKey, (chatTurn) => ({
						...chatTurn,
						answer: chatTurn.answer + answerChunk,
					})),
				)
			},
			onToolCalls: (toolCalls) =>
				canReceiveChatReply() &&
				applyTopicChatToolCalls({
					spokenAnswerKey: sentChatTurn.spokenAnswerKey,
					toolCalls,
					topicId: chatPage.topicId,
					setChatTurns,
					setTopicDraft,
					onNotice,
					onNewTopicChatOpened: () => {
						shouldOpenNewTopicChatRef.current = true
					},
					onTopicCreated: (createdTopicId) => {
						isTopicCreatedRef.current = true
						void openCreatedTopic(createdTopicId)
					},
				}),
			onSaved: () => finishSendOnce(null),
			// a suggestion belongs to the chat turn it followed, in the account and conversation it arrived in
			onSuggestedReply: (suggestedReplyText) => {
				if (isCurrentChat() && latestSentChatTurnKeyRef.current === sentChatTurn.spokenAnswerKey) {
					setReceivedSuggestedReply({
						spokenAnswerKey: sentChatTurn.spokenAnswerKey,
						text: suggestedReplyText,
						isCurrentChat,
					})
				}
			},
			signal: chatReplyController.signal,
			topicDraft: chatPage.newTopic ? topicDraft : undefined,
			isSpoken: isSpokenQuestion,
		})
		finishSendOnce(chatSendResult)
	}

	// clear the draft from the composer and return its attachments. add them to the kept attachments right away on a
	// topic's page
	function takeDraftAttachments(): ChatAttachment[] {
		setDraftQuestion("")
		clearDraft()
		if (chatPage.topicId) {
			setKeptAttachments((previousKeptAttachments) => [
				...previousKeptAttachments,
				...toKeptAttachmentPlaceholders(draftAttachments),
			])
		}
		return draftAttachments
	}

	// complete the chat turn the reply filled, then follow wherever that reply pointed
	type FinishSendOptions = { spokenAnswerKey: string; chatSendResult: ChatSendResult; isCurrentChat: () => boolean }
	function finishSend({ spokenAnswerKey, chatSendResult, isCurrentChat }: FinishSendOptions): void {
		if (!isCurrentChat()) {
			return
		}
		// a stop before any text drops the whole chat turn, so the empty bubble never lingers
		setChatTurns((previousChatTurns) => toFinishedChatTurns(previousChatTurns, { spokenAnswerKey, chatSendResult }))
		setIsChatReplyStreaming(false)
		startLinkPreviewRefresh(spokenAnswerKey)
		// open the new-topic chat the reply asked for
		if (shouldOpenNewTopicChatRef.current) {
			shouldOpenNewTopicChatRef.current = false
			setChatId({ kind: "private", newTopic: true })
		}
		if (!isTopicCreatedRef.current) {
			return
		}
		isTopicCreatedRef.current = false

		// a stopped send returns before the server has written the created turn, so the clear would race that write
		// and leave the conversation half gone
		if (chatSendResult !== "stopped") {
			void endCreatedTopicConversation()
		}
	}

	// a created topic ends the conversation that made it, so the next topic starts from nothing. the reply stays on
	// screen until the next question, and a clear the server turned down leaves the conversation whole on both sides
	async function endCreatedTopicConversation(): Promise<void> {
		const isCurrentChat = toCurrentChatGuard()
		if ((await sendClearChat(chatPage)) && isCurrentChat()) {
			setIsConversationEnded(true)
		}
	}

	// cut the chat turn in progress. the text already on screen stays there
	function stopChatReply(): void {
		visitAction("visit_chat_action", { action: "stop" })
		chatReplyAbortRef.current?.abort()
	}

	// wipe the conversation and chat attachments server-side, then locally once the server confirms
	async function clearChatConversation(): Promise<boolean> {
		visitAction("visit_chat_action", { action: "clear" })
		const isCurrentChat = toCurrentChatGuard()
		if ((await sendClearChat(chatPage)) && isCurrentChat()) {
			chatConversationGates.clearChatHistoryCursor()
			setChatTurns([])
			setKeptAttachments([])
			setReceivedSuggestedReply(null)
			// reset the topic draft and its files with the conversation
			resetTopicDraft()
			return true
		}
		return false
	}

	return {
		chatTurns,
		question: draftQuestion,
		setQuestion: setDraftQuestion,
		attachments: draftAttachments,
		keptAttachments,
		...chatConversationGates,
		editableTopicDraft,
		topicDraft,
		isStreaming: isChatReplyStreaming,
		receivedSuggestedReply,
		voiceChatPage,
		send: sendChatQuestion,
		stop: stopChatReply,
		clear: clearChatConversation,
	}
}

/**
 * Removes podcast and attachment notes from a retried question.
 */
export function toAskedQuestion(question: string): string {
	const { question: questionWithoutPodcastEpisodeNote } = toPodcastEpisodeNoteParts(question)
	return withoutAttachmentNote(questionWithoutPodcastEpisodeNote).trim()
}
