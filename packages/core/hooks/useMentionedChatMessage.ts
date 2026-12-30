import { useEffect, useState } from "react"
import { isSameChat } from "../lib/chatConversations"
import { clearMentionedChatMessage, toChatId, useChatMessageMentioned } from "../stores/chatConversationStore"
import type { ChatRoomState } from "./useChatRoom"
import { useStableCallback } from "./useStableCallback"

/**
 * Follow a mention through earlier pages, leaving failed reads for the room's retry control.
 */
export function useMentionedChatMessage({
	chatRoom,
	teamId,
	topicId,
	onChatMessageFound,
}: {
	chatRoom: ChatRoomState
	teamId: string
	topicId: string | null
	onChatMessageFound: (mentionedChatMessageId: number) => void
}): string | null {
	// Keep a pending jump tied to its room and refresh callbacks without repeating a page on unrelated renders.
	const mentionedChatMessageId = useChatMessageMentioned()
	const { chatMessages, hasEarlierChatMessages, isLoaded, isRejected, hasMessagePageLoadFailed } = chatRoom
	const isChatRoomReady = isLoaded && !isRejected
	const loadEarlierChatMessages = useStableCallback(chatRoom.loadEarlierChatMessages)
	const scrollToChatMessage = useStableCallback(onChatMessageFound)
	const [isMentionedChatMessageMissing, setIsMentionedChatMessageMissing] = useState(false)

	// Clear the previous notice on a room switch.
	// biome-ignore lint/correctness/useExhaustiveDependencies: changing rooms resets the notice
	useEffect(() => {
		setIsMentionedChatMessageMissing(false)
	}, [teamId, topicId])

	// Stop once the message is visible, the room ends or a request fails.
	useEffect(() => {
		if (
			mentionedChatMessageId === null ||
			!isChatRoomReady ||
			!isSameChat(toChatId(), { kind: "room", teamId, topicId })
		) {
			return
		}
		// Consume each target once before asking the platform list to jump.
		if (chatMessages.some((chatMessage) => chatMessage.id === mentionedChatMessageId)) {
			clearMentionedChatMessage()
			setIsMentionedChatMessageMissing(false)
			scrollToChatMessage(mentionedChatMessageId)
			return
		}

		// Resume a failed jump only after the reader retries.
		if (hasMessagePageLoadFailed) {
			return
		}
		if (hasEarlierChatMessages && chatMessages.length > 0) {
			void loadEarlierChatMessages()
			return
		}
		// Report the exhausted history without replacing the conversation.
		clearMentionedChatMessage()
		setIsMentionedChatMessageMissing(true)
	}, [
		mentionedChatMessageId,
		teamId,
		topicId,
		isChatRoomReady,
		chatMessages,
		hasEarlierChatMessages,
		hasMessagePageLoadFailed,
		loadEarlierChatMessages,
		scrollToChatMessage,
	])

	return isMentionedChatMessageMissing && mentionedChatMessageId === null
		? "That message is no longer in this chat room."
		: null
}
