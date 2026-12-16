import { fetchBadges } from "@carlnotes/client/badgeClient"
import { fetchChatRooms } from "@carlnotes/client/chatRoomClient"
import { useEffect } from "react"
import { isFocusedAndOnline, subscribeToFocusAndOnline } from "../lib/focusAndOnline"
import { startUpdateBadgePoll } from "../lib/updateBadgePoll"
import { toCurrentChatAccountGuard } from "../stores/chatConversationStore"
import { markChatRoomsLoadFailed, setChatRooms } from "../stores/chatRoomStore"
import { beginCommentMentionsRead, setCommentMentions } from "../stores/commentMentionStore"
import { resetNoteBadges } from "../stores/noteBadgeStore"
import { setOpenReportCount } from "../stores/openReportStore"
import { beginTopicInviteBadgeRead, setTopicInviteBadges } from "../stores/topicInviteStore"
import { beginNoteBadgeRead } from "./useNoteBadges"

/**
 * Polls the chat mention count, the waiting topic invitations, and an admin's open report count for the signed-in
 * account, using Query's browser or native foreground and connectivity adapters, and reloads the chat rooms when the
 * mention count changes.
 */
export function useUpdateBadges(userId: string | null | undefined, reloadChatRooms: () => void): void {
	useEffect(() => {
		// Reset every account-owned list before starting the new account's poll.
		resetNoteBadges(userId ?? null)
		setCommentMentions([])
		setTopicInviteBadges([])
		setOpenReportCount(0)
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
					applyNotes(badges.notes.badges)
					applyMentions(badges.mentions.commentMentions)
					applyInvites(badges.topicInvites)
					setOpenReportCount(badges.reports?.openReportCount ?? 0)
				}
			},
		})
	}, [userId, reloadChatRooms])
}

let chatRoomListReadVersion = 0

/** Returns whether this chat room list read settled for the current account before a newer read replaced it. */
export async function reloadChatRooms(): Promise<boolean> {
	// a menu refresh can finish after a subsequent join or leave has already reloaded the list
	const isCurrentAccount = toCurrentChatAccountGuard()
	const version = ++chatRoomListReadVersion
	const chatRooms = await fetchChatRooms().catch(() => null)
	if (!isCurrentAccount() || version !== chatRoomListReadVersion) {
		return false
	}

	// only the newest read can change membership. a failed refresh keeps the last confirmed chat rooms
	if (chatRooms === null) {
		markChatRoomsLoadFailed()
	} else {
		setChatRooms(chatRooms)
	}
	return true
}
