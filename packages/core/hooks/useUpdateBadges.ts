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
				const applyNotes = beginNoteBadgeRead(userId)
				const applyMentions = beginCommentMentionsRead()
				const applyInvites = beginTopicInviteBadgeRead()
				return (badges) => {
					applyNotes(badges.notes.badges)
					applyMentions(badges.mentions.commentMentions)
					applyInvites(badges.topicInvites)
					setOpenReportCount(badges.reports?.openReportCount ?? 0)
				}
			},
		})
	}, [userId, reloadChatRooms])
}

/**
 * Reloads the chat rooms into the shared store for the current account, records a failed read there, and leaves the
 * store alone for a replaced account.
 */
export async function reloadChatRooms(): Promise<void> {
	const isCurrentAccount = toCurrentChatAccountGuard()
	try {
		const chatRooms = await fetchChatRooms()
		if (isCurrentAccount()) {
			setChatRooms(chatRooms)
		}
	} catch {
		// the rooms shown stay
		if (isCurrentAccount()) {
			markChatRoomsLoadFailed()
		}
	}
}
