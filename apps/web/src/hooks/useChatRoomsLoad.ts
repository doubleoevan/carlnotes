// the web chat panel's read of the chat rooms
import { reloadChatRooms } from "@carlnotes/core/hooks/useUpdateBadges"
import { activateChatAccount } from "@carlnotes/core/stores/chatConversationStore"
import { setChatRooms, useHasReadTeamChatRoom, useHasReadTopicChatRooms } from "@carlnotes/core/stores/chatRoomStore"
import { useCallback, useEffect, useState } from "react"

/**
 * Reads the chat rooms for the dropdown menu, and returns whether the user's list has loaded yet with the chat rooms of
 * the page's topic.
 */
export function useChatRoomsLoad(
	userId: string | undefined,
	pageTopicId: string | null | undefined,
	pageTeamId?: string | null,
): { hasLoadedChatRooms: boolean; updateChatRooms: () => void } {
	// each account starts with its own chat state
	const [hasLoadedChatRooms, setHasLoadedChatRooms] = useState(false)
	useEffect(() => activateChatAccount(userId ?? null), [userId])

	// read the list, with the chat rooms of a topic that it may be too old to include
	const readChatRooms = useCallback(
		(openingTopicId?: string, openingTeamId?: string): void => {
			// a visitor has no chat rooms
			if (!userId) {
				setChatRooms([])
				setHasLoadedChatRooms(true)
				return
			}

			// only the latest read for this account can finish loading the switcher
			void reloadChatRooms(openingTopicId, openingTeamId).then((isCurrentRead) => {
				if (isCurrentRead) {
					setHasLoadedChatRooms(true)
				}
			})
		},
		[userId],
	)
	const updateChatRooms = useCallback((): void => readChatRooms(), [readChatRooms])

	// a user change starts the list over. the badge poll's first read loads a user's rooms, so only a visitor's
	// empty list is set here
	useEffect(() => {
		setHasLoadedChatRooms(false)
		if (!userId) {
			updateChatRooms()
		}
	}, [userId, updateChatRooms])

	// a page opened on an older topic reads the list again with that topic's chat rooms, and so does the next page if the
	// user leaves before the read ends
	const hasReadPageTopic = useHasReadTopicChatRooms(pageTopicId)
	const hasReadPageTeam = useHasReadTeamChatRoom(pageTeamId)
	const hasReadPageRooms = hasReadPageTeam && hasReadPageTopic

	// Refresh once for a team or topic absent from the loaded pages.
	useEffect(() => {
		if (hasLoadedChatRooms && !hasReadPageRooms) {
			readChatRooms(pageTopicId ?? undefined, pageTeamId ?? undefined)
		}
	}, [hasLoadedChatRooms, pageTopicId, pageTeamId, hasReadPageRooms, readChatRooms])
	return { hasLoadedChatRooms: hasLoadedChatRooms && hasReadPageRooms, updateChatRooms }
}
