// the update counts a badge reads from the shared stores: every waiting group for a menu trigger, and one page's own

import type { TopicInviteBadge } from "@carlnotes/contracts/invites"
import type { UpdateBadges } from "../lib/updateCounts"
import {
	useAllChatMentions,
	useAllTeamChatMentions,
	useAllTopicChatMentions,
	useChatMentionCount,
	useTeamMentions,
	useTopicMentions,
} from "../stores/chatRoomStore"
import { useCommentMentions, usePageCommentMentions } from "../stores/commentMentionStore"
import { useAllNoteBadges, useNoteTotals, usePageNoteBadges, usePageNoteTotals } from "../stores/noteBadgeStore"
import { useOpenReportCount } from "../stores/openReportStore"
import { useTopicInviteBadges, useTopicInviteCount } from "../stores/topicInviteStore"
import { useTransferNotices } from "../stores/transferNoticeStore"

/**
 * Reads every unread chat mention, unseen Comment Mention, note change, topic invitation, Transfer Offer, and open
 * report, for a menu trigger's one badge.
 */
export function useAllUpdateBadges(): UpdateBadges {
	const chatMentions = useAllChatMentions()
	return {
		chatMentions,
		chatMentionCount: useChatMentionCount(chatMentions),
		commentMentions: useCommentMentions(),
		noteBadges: useAllNoteBadges(),
		noteTotals: useNoteTotals("all"),
		invites: useTopicInviteBadges(),
		transferNotices: useTransferNotices(),
		topicInviteCount: useTopicInviteCount(),
		openReportCount: useOpenReportCount(),
	}
}

// the user menu's rows that show a badge
export type UserMenuBadgeLabel = "Profile" | "Teams" | "Activity" | "Admin"

/**
 * Reads what each user menu row sums into its badge. Profile has the topics' chats and notes, and Teams the teams' own.
 * Activity has the waiting topic invitations and Transfer Offers, and Admin the open reports.
 */
export function useUserMenuUpdateBadges(): Record<UserMenuBadgeLabel, UpdateBadges> {
	// what the last poll read, split into the topics' and the teams' own
	const topicChatMentions = useAllTopicChatMentions()
	const teamChatMentions = useAllTeamChatMentions()
	const noteBadges = useAllNoteBadges()
	const topicInviteBadges = useTopicInviteBadges()
	const transferNotices = useTransferNotices()
	const openReportCount = useOpenReportCount()
	return {
		Profile: {
			chatMentions: topicChatMentions,
			chatMentionCount: useChatMentionCount(topicChatMentions, "topic"),
			noteTotals: useNoteTotals("topic"),
			noteBadges: noteBadges.filter((noteBadge) => noteBadge.topicId !== null),
			invites: [],
		},
		Teams: {
			chatMentions: teamChatMentions,
			chatMentionCount: useChatMentionCount(teamChatMentions, "team"),
			noteTotals: useNoteTotals("team"),
			noteBadges: noteBadges.filter((noteBadge) => noteBadge.teamId !== null),
			invites: [],
		},
		Activity: {
			chatMentions: [],
			noteBadges: [],
			transferNotices,
			invites: topicInviteBadges,
			topicInviteCount: useTopicInviteCount(),
		},
		Admin: { chatMentions: [], noteBadges: [], invites: [], openReportCount },
	}
}

// one page's waiting groups, and where its badge goes
export type PageUpdateBadges = UpdateBadges & {
	// the badge opens the chat if a chat mention waits, else the page
	hasChatMention: boolean
	// the team whose chat room holds the first waiting chat mention
	chatTeamId: string | undefined
}

export type UsePageUpdateBadgesOptions = {
	topicId: string | null
	teamId?: string
	pendingTopicInvite?: TopicInviteBadge | null
}

/**
 * Reads a page's mentions and note changes. An Activity row supplies its own pending Topic invitation
 * so the count follows the row even while the account's badge poll is catching up.
 */
export function usePageUpdateBadges({
	topicId,
	teamId,
	pendingTopicInvite,
}: UsePageUpdateBadgesOptions): PageUpdateBadges {
	// the unread chat mentions for this page, already minus the chat rooms opened this session
	const topicMentions = useTopicMentions(topicId ?? "")
	const teamMentions = useTeamMentions(teamId ?? "")
	const chatMentions = topicId ? topicMentions : teamMentions

	// the notes waiting on the same page, already minus the ones opened this session
	const noteBadges = usePageNoteBadges(topicId, teamId)

	// the mentions in the topic's own thread and its findings' threads
	const topicCommentMentions = usePageCommentMentions({ kind: "topic", id: topicId ?? "" })
	const commentMentions = topicId ? topicCommentMentions : []
	return {
		chatMentions,
		commentMentions,
		noteBadges,
		noteTotals: usePageNoteTotals(topicId, teamId),
		invites: pendingTopicInvite && pendingTopicInvite.topicId === topicId ? [pendingTopicInvite] : [],
		hasChatMention: chatMentions.length > 0,
		chatTeamId: chatMentions[0]?.teamId,
	}
}
