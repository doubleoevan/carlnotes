// the stored conversation's load into the private chat, and the gates that the load resolves

import { showClientError } from "@carlnotes/client/apiClient"
import { type ChatPage, fetchChatConversation } from "@carlnotes/client/chatClient"
import type { ChatConversation, KeptChatAttachment } from "@carlnotes/contracts/chat"
import type { TopicDraft } from "@carlnotes/contracts/topicPayloads"
import { EMPTY_TOPIC_DRAFT } from "@carlnotes/contracts/topicPayloads"
import { useEffect, useRef, useState } from "react"
import { type ChatTurn, toLoadedChatTurn } from "../lib/chatTurns"
import { toProposedTopicEdit } from "../lib/topicToolCalls"
import {
	clearProposedTopicEdit,
	startEditingTopic,
	toCurrentChatGuard,
	useChatConversation,
} from "../stores/chatConversationStore"
import { FIRST_ITEM_INDEX_START } from "./useChatMessagePages"
import { useLinkPreviewRefresh } from "./useLinkPreviewRefresh"

// the state that the conversation load fills, which the rest of the chat shares
type UseChatConversationLoadOptions = {
	page: ChatPage
	setChatTurns: React.Dispatch<React.SetStateAction<ChatTurn[]>>
	setTopicDraft: React.Dispatch<React.SetStateAction<TopicDraft>>
	setKeptAttachments: React.Dispatch<React.SetStateAction<KeptChatAttachment[]>>
	onAccessLost: () => void
	onLoadError?: (loadErrorMessage: string) => void
}

// the gates that the conversation load resolves, and whether the load has finished
export type ChatConversationGates = {
	// what the user may do in the chat
	canChat: boolean
	// whether this conversation requires sign-up
	isSignupRequired: boolean
	// whether the monthly chat budget is exhausted
	isBudgetExhausted: boolean
	// whether this user may edit the topic in the chat
	canEditTopic: boolean
	// whether this is the user's first topic
	isFirstTopic: boolean
	// how many more topics the plan holds and its limit, on the new-topic chat alone
	topicsRemaining: number | null
	topicLimit: number | null
	// whether the mic and the play buttons render, which needs a transcription model and a speech model
	isVoiceChatConfigured: boolean
	// whether this conversation shows suggested replies, off for a load that does not say
	isSuggestedReplyOn: boolean
	// true once the conversation load finishes, so the panel can select its opening state from what came back
	isLoaded: boolean
	hasLoadFailed: boolean
	firstChatTurnIndex: number
	loadEarlierChatTurns?: () => Promise<void>
	clearChatHistoryCursor: () => void
	reload: () => void
}

/**
 * Loads a stored conversation and its access gates.
 */
export function useChatConversationLoad({
	page: chatPage,
	setChatTurns,
	setTopicDraft,
	setKeptAttachments,
	onAccessLost,
	onLoadError = showClientError,
}: UseChatConversationLoadOptions): ChatConversationGates & {
	startLinkPreviewRefresh: (spokenAnswerKey: string) => void
	hasLostChatAccess: boolean
} {
	// the gates that the conversation load resolves
	const [canChat, setCanChat] = useState(false)
	const [isSignupRequired, setIsSignupRequired] = useState(false)
	const [isBudgetExhausted, setIsBudgetExhausted] = useState(false)
	const [canEditTopic, setCanEditTopic] = useState(false)
	const [isFirstTopic, setIsFirstTopic] = useState(false)
	const [topicsRemaining, setTopicsRemaining] = useState<number | null>(null)
	const [topicLimit, setTopicLimit] = useState<number | null>(null)
	// the voice and suggested reply switches the server reads
	const [isVoiceChatConfigured, setIsVoiceChatConfigured] = useState(false)
	const [isSuggestedReplyOn, setIsSuggestedReplyOn] = useState(false)
	// whether the load has finished
	const [hasLostChatAccess, setHasLostChatAccess] = useState(false)
	const [isChatHistoryLoaded, setIsChatHistoryLoaded] = useState(false)
	const [hasChatHistoryLoadFailed, setHasChatHistoryLoadFailed] = useState(false)
	const [historyLoadCount, setHistoryLoadCount] = useState(0)
	const [chatHistoryCursor, setChatHistoryCursor] = useState<string>()
	// Keep the same virtual index for visible turns when an older page arrives.
	const [firstChatTurnIndex, setFirstChatTurnIndex] = useState(FIRST_ITEM_INDEX_START)
	const isLoadingHistory = useRef(false)
	const isLoadingEarlierTurns = useRef(false)
	const chatHistoryVersion = useRef(0)
	const { accountId } = useChatConversation()

	// invalidate both in-flight reads and the position of the previous first turn
	function resetHistoryPages(): void {
		chatHistoryVersion.current++
		isLoadingEarlierTurns.current = false
		setFirstChatTurnIndex(FIRST_ITEM_INDEX_START)
		setChatHistoryCursor(undefined)
	}

	function reloadChatHistory(): void {
		setHistoryLoadCount((previousHistoryLoadCount) => previousHistoryLoadCount + 1)
	}

	// replace the full panel both on first load and when a later page reports lost access
	function replaceConversation(chatConversation: Awaited<ReturnType<typeof fetchChatConversation>>): void {
		isLoadingHistory.current = false
		setHasLostChatAccess(!!chatConversation.hasLostChatAccess)
		if (chatConversation.hasLostChatAccess) {
			resetHistoryPages()
			onAccessLost()
		}
		// install the turns and their history cursor together
		setChatHistoryCursor(chatConversation.chatHistoryCursor)
		setChatTurns(chatConversation.chatTurns.map(toLoadedChatTurn))
		// update permissions and plan limits together
		setCanChat(chatConversation.canChat)
		setIsSignupRequired(chatConversation.isSignupRequired)
		setIsBudgetExhausted(chatConversation.isBudgetExhausted)
		setCanEditTopic(chatConversation.canEditTopic)
		setIsFirstTopic(chatConversation.isFirstTopic ?? false)
		setTopicsRemaining(chatConversation.topicsRemaining ?? null)
		setTopicLimit(chatConversation.topicLimit ?? null)
		// restore voice and suggested replies only while the reader has access
		setIsVoiceChatConfigured(chatConversation.isVoiceChatConfigured)
		setIsSuggestedReplyOn(chatConversation.isSuggestedReplyOn ?? false)
		// restore the draft and any outstanding proposal
		setTopicDraft(chatConversation.topicDraft ?? EMPTY_TOPIC_DRAFT)
		restoreProposedTopicEdit(chatPage, chatConversation)
		// show the panel after restoring the kept files
		setKeptAttachments(chatConversation.keptAttachments ?? [])
		setIsChatHistoryLoaded(true)
	}

	// apply the same revocation rules when refreshing cards as when fetching history
	const startLinkPreviewRefresh = useLinkPreviewRefresh(
		chatPage,
		accountId,
		setChatTurns,
		replaceConversation,
		chatHistoryVersion,
	)

	// the page object is rebuilt each render, so the effect depends on the fields that name the conversation
	// biome-ignore lint/correctness/useExhaustiveDependencies: the page's ids identify the conversation
	useEffect(() => {
		// invalidate both a successful load and an error if a later read revokes access
		const initialHistoryVersion = chatHistoryVersion.current
		const isCurrentChat = toCurrentChatGuard()
		const isCurrentHistoryLoad = (): boolean => initialHistoryVersion === chatHistoryVersion.current && isCurrentChat()
		isLoadingHistory.current = true
		setIsChatHistoryLoaded(false)
		setHasChatHistoryLoadFailed(false)
		setCanChat(false)
		// the load, applied only while this topic and conversation are still on screen
		setChatHistoryCursor(undefined)
		isLoadingEarlierTurns.current = false
		setFirstChatTurnIndex(FIRST_ITEM_INDEX_START)
		// load the current page
		fetchChatConversation(chatPage, {})
			.then((chatConversation) => {
				if (!isCurrentHistoryLoad()) {
					return
				}
				replaceConversation(chatConversation)
			})
			.catch(() => {
				// a failed load still finishes, so the panel never waits on a load that already failed
				if (!isCurrentHistoryLoad()) {
					return
				}
				isLoadingHistory.current = false
				setHasChatHistoryLoadFailed(true)
				onLoadError("Carl could not open this conversation. Refresh to try again.")
				setIsChatHistoryLoaded(true)
			})

		// leaving this topic discards any request in progress for it
		return () => {
			chatHistoryVersion.current++
		}
	}, [chatPage.topicId, chatPage.teamId, chatPage.newTopic, setKeptAttachments, accountId, historyLoadCount])
	async function loadEarlierChatTurns(): Promise<void> {
		// Several scroll events can reach the boundary before React renders another frame.
		if (!chatHistoryCursor || isLoadingEarlierTurns.current) {
			return
		}

		// Discard pending pages after a clear, reload or account change.
		const requestedHistoryVersion = chatHistoryVersion.current
		const isCurrentChat = toCurrentChatGuard()
		const isCurrentHistoryPage = (): boolean =>
			requestedHistoryVersion === chatHistoryVersion.current && isCurrentChat()
		isLoadingEarlierTurns.current = true
		try {
			// request earlier turns
			const earlierChatConversationPage = await fetchChatConversation(chatPage, { before: chatHistoryCursor })
			if (!isCurrentHistoryPage()) {
				return
			}
			if (earlierChatConversationPage.hasLostChatAccess) {
				replaceConversation(earlierChatConversationPage)
				return
			}
			// prepend the page and shift the first index
			const earlierChatTurns = earlierChatConversationPage.chatTurns.map(toLoadedChatTurn)
			setFirstChatTurnIndex((firstChatTurnIndexBeforeLoad) => firstChatTurnIndexBeforeLoad - earlierChatTurns.length)
			setChatTurns((loadedChatTurns) => [...earlierChatTurns, ...loadedChatTurns])
			setChatHistoryCursor(earlierChatConversationPage.chatHistoryCursor)
		} catch {
			// report errors only for the current conversation
			if (isCurrentHistoryPage()) {
				onLoadError("Couldn't load earlier messages.")
			}
		} finally {
			// release the current loading guard
			if (requestedHistoryVersion === chatHistoryVersion.current) {
				isLoadingEarlierTurns.current = false
			}
		}
	}
	return {
		startLinkPreviewRefresh,
		hasLostChatAccess,
		clearChatHistoryCursor: () => {
			// replace a mobile reload invalidated by the confirmed clear
			resetHistoryPages()
			if (isLoadingHistory.current) {
				reloadChatHistory()
			}
		},
		firstChatTurnIndex,
		loadEarlierChatTurns: chatHistoryCursor ? loadEarlierChatTurns : undefined,
		canChat,
		isSignupRequired,
		isBudgetExhausted,
		canEditTopic,
		isFirstTopic,
		topicsRemaining,
		topicLimit,
		isVoiceChatConfigured,
		isSuggestedReplyOn,
		isLoaded: isChatHistoryLoaded,
		hasLoadFailed: hasChatHistoryLoadFailed,
		reload: reloadChatHistory,
	}
}

// restored history supersedes a cached proposal, including one cancelled on another device
function restoreProposedTopicEdit(chatPage: ChatPage, chatConversation: ChatConversation): void {
	const proposedTopicEdit = toProposedTopicEdit(chatConversation.chatTurns)
	clearProposedTopicEdit()
	if (chatPage.topicId && proposedTopicEdit && chatConversation.canEditTopic) {
		startEditingTopic(chatPage.topicId, proposedTopicEdit)
	}
}
