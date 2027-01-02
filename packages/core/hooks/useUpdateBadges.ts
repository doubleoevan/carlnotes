import { fetchBadges } from "@carlnotes/client/badgeClient"
import { fetchChatRooms } from "@carlnotes/client/chatRoomClient"
import { useEffect } from "react"
import { isFocusedAndOnline, subscribeToFocusAndOnline } from "../lib/focusAndOnline"
import { startUpdateBadgePoll } from "../lib/updateBadgePoll"
import { toCurrentChatAccountGuard, toOpenTeamIds, toOpenTopicIds } from "../stores/chatConversationStore"
import { addChatRooms, markChatRoomsLoadFailed, setChatRooms, toNextChatRoomsCursor } from "../stores/chatRoomStore"
import { beginCommentMentionsRead, setCommentMentions } from "../stores/commentMentionStore"
import { resetNoteBadges } from "../stores/noteBadgeStore"
import { setOpenReportCount } from "../stores/openReportStore"
import { beginTopicInviteBadgeRead, setTopicInviteBadges } from "../stores/topicInviteStore"
import { setTransferNotices } from "../stores/transferNoticeStore"
import { beginNoteBadgeRead } from "./useNoteBadges"

/**
 * Polls the signed-in account's chat mentions, topic invitations, Transfer Offers and, for an admin, open reports.
 * Reloads the chat rooms when the mention count changes.
 */
export function useUpdateBadges(userId: string | null | undefined, reloadChatRooms: () => void): void {
	useEffect(() => {
		// Reset every account-owned list before starting the new account's poll.
		resetNoteBadges(userId ?? null)
		setCommentMentions([])
		setTopicInviteBadges([])
		setTransferNotices([])
		setOpenReportCount(0)

		// poll for a signed-in account only
		if (!userId) {
			return
		}
		return startUpdateBadgePoll({
			isActive: isFocusedAndOnline,
			subscribe: subscribeToFocusAndOnline,
			isCurrentAccount: toCurrentChatAccountGuard(),
			fetchBadges,
			onChatMentionCountChange: reloadChatRooms,
			beginBadgesRead: () => {
				// capture the readers for this account
				const applyNotes = beginNoteBadgeRead(userId)
				const applyMentions = beginCommentMentionsRead()
				const applyInvites = beginTopicInviteBadgeRead()
				return (badges) => {
					// update each badge list and the open report count
					applyNotes(badges.notes)
					applyMentions(badges.mentions.commentMentions)
					applyInvites(badges.topicInvites, badges.topicInviteCount)
					setTransferNotices(badges.transferNotices ?? [])
					setOpenReportCount(badges.reports?.openReportCount ?? 0)
				}
			},
		})
	}, [userId, reloadChatRooms])
}

let chatRoomListReadVersion = 0
// the cursor of the page of older chat rooms being read
let loadingChatRoomsCursor: string | null = null

/**
 * Reads the first page of the chat rooms again, with the chat rooms of the open page's and conversation's topics, and
 * of a topic that the caller is about to open. Returns whether this read settled for the current account before a newer
 * read replaced it.
 */
export async function reloadChatRooms(openingTopicId?: string, openingTeamId?: string): Promise<boolean> {
	// a menu refresh can finish after a subsequent join or leave has already reloaded the list
	const isCurrentAccount = toCurrentChatAccountGuard()
	const version = ++chatRoomListReadVersion
	const openTopicIds = [...new Set([...toOpenTopicIds(), ...(openingTopicId ? [openingTopicId] : [])])]
	const openTeamIds = [...new Set([...toOpenTeamIds(), ...(openingTeamId ? [openingTeamId] : [])])]
	const chatRoomsPage = await fetchChatRooms({ openTopicIds, openTeamIds }).catch(() => null)
	if (!isCurrentAccount() || version !== chatRoomListReadVersion) {
		return false
	}

	// only the newest read can change membership. a failed refresh keeps the last confirmed chat rooms
	if (chatRoomsPage === null) {
		markChatRoomsLoadFailed(openTopicIds, openTeamIds)
	} else {
		setChatRooms(chatRoomsPage.rooms, {
			nextCursor: chatRoomsPage.nextCursor,
			openTopicIds,
			topicMentionCount: chatRoomsPage.topicMentionCount,
			teamMentionCount: chatRoomsPage.teamMentionCount,
			openTeamIds,
		})
	}
	return true
}

/**
 * Adds the next page of older chat rooms, if the last page read has one after it. A failed read adds nothing, and
 * opening the menu again reads the list from the start.
 */
export async function loadOlderChatRooms(): Promise<void> {
	// nothing is left to read, or a scroll already asked for this page
	const cursor = toNextChatRoomsCursor()
	if (!cursor || cursor === loadingChatRoomsCursor) {
		return
	}

	// read the page
	const isCurrentAccount = toCurrentChatAccountGuard()
	const startedReadVersion = chatRoomListReadVersion
	loadingChatRoomsCursor = cursor
	const chatRoomsPage = await fetchChatRooms({ cursor }).catch(() => null)

	// a read of another page that started since then keeps its own cursor
	if (loadingChatRoomsCursor === cursor) {
		loadingChatRoomsCursor = null
	}

	// a failed read adds nothing
	if (!chatRoomsPage || !isCurrentAccount()) {
		return
	}

	// read again if a reload since then replaced the list that this page follows
	if (startedReadVersion !== chatRoomListReadVersion || cursor !== toNextChatRoomsCursor()) {
		return loadOlderChatRooms()
	}
	addChatRooms(chatRoomsPage.rooms, chatRoomsPage.nextCursor)
}
