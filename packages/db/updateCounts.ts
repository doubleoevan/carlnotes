// the update count that a push sets as the app icon badge, counted for many users at once
// it sums unseen chat mentions, unread note changes, waiting topic invitations and new Transfer Offers
import { and, count, countDistinct, eq, inArray, isNull, or, type SQL } from "drizzle-orm"
import { toNotUserBlockedAuthorFilter, toTeamHoldsTopicFilter, toUnreportedFilter } from "./contentFilters"
import { db } from "./index"
import { JOINED_USER_INVITE_ADDRESS, toPendingTopicInviteFilter } from "./inviteFilters"
import { loadNoteCounts } from "./noteBadges"
import { chatRoomMentions, chatRoomMessages } from "./schema/chat"
import { invites } from "./schema/invites"
import { teamMembers } from "./schema/teams"
import { topics } from "./schema/topics"
import { topicTransferOffers } from "./schema/topicTransfers"
import { users } from "./schema/users"
import { toNewTransferNoticeFilter } from "./topicTransfers"

/**
 * Returns the filter for the unseen chat mentions of one user, or of each of several users, leaving out a mention by a
 * person the mentioned user blocked and one in a chat message that user reported.
 */
export function toUnseenChatMentionFilter(userIds: string | string[]): SQL | undefined {
	// one user's blocks and reports are read by their id, and several users' by each mention's own user
	const mentionedUserId = typeof userIds === "string" ? userIds : chatRoomMentions.userId
	return and(
		typeof userIds === "string" ? eq(chatRoomMentions.userId, userIds) : inArray(chatRoomMentions.userId, userIds),
		isNull(chatRoomMentions.seenAt),
		toNotUserBlockedAuthorFilter(mentionedUserId, chatRoomMessages.authorUserId),
		toUnreportedFilter(mentionedUserId, "chatMessage", chatRoomMessages.id),
	)
}

/**
 * Loads the update count of each user in four grouped reads, 0 for a user with nothing new.
 * It sums the unseen chat mentions, unread note changes, pending topic invitations and new Transfer Offers.
 */
export async function loadUpdateCounts(userIds: string[]): Promise<Map<string, number>> {
	// no user reads nothing
	if (userIds.length === 0) {
		return new Map()
	}

	// load the four parts of the count at once, each grouped by user
	const updatePartCounts = await Promise.all([
		loadChatMentionCounts(userIds),
		loadNoteCounts(userIds),
		loadTopicInviteCounts(userIds),
		loadTransferNoticeCounts(userIds),
	])

	// sum each user's parts
	const toUpdateCount = (userId: string): number =>
		updatePartCounts.reduce((updateCount, partCountByUserId) => updateCount + (partCountByUserId.get(userId) ?? 0), 0)
	return new Map(userIds.map((userId) => [userId, toUpdateCount(userId)]))
}

// each user's unseen chat mentions in the chat rooms of the teams they are an active member of: a team's own chat
// room, and its room of each topic that the same team still owns or holds a share of
export async function loadChatMentionCounts(userIds: string[]): Promise<Map<string, number>> {
	// a mention counts only in a chat room of a team that its user is still an active member of
	const isActiveMember = and(
		eq(teamMembers.userId, chatRoomMentions.userId),
		eq(teamMembers.teamId, chatRoomMessages.teamId),
		eq(teamMembers.isActive, true),
	)
	const chatRoomFilter = or(
		isNull(chatRoomMessages.topicId),
		toTeamHoldsTopicFilter(chatRoomMessages.teamId, chatRoomMessages.topicId),
	)

	// count the mentions by their user
	const chatMentionRows = await db
		.select({ userId: chatRoomMentions.userId, chatMentionCount: count() })
		.from(chatRoomMentions)
		.innerJoin(chatRoomMessages, eq(chatRoomMentions.messageId, chatRoomMessages.id))
		.innerJoin(teamMembers, isActiveMember)
		.where(and(toUnseenChatMentionFilter(userIds), chatRoomFilter))
		.groupBy(chatRoomMentions.userId)

	// each user's count under their id
	return new Map(chatMentionRows.map((chatMentionRow) => [chatMentionRow.userId, chatMentionRow.chatMentionCount]))
}

// each user's topics with an invitation waiting for their answer. an email and a username invitation to one topic
// count once, as the Activity page shows one row
async function loadTopicInviteCounts(userIds: string[]): Promise<Map<string, number>> {
	// join each waiting invitation to the user it addresses, and count that user's topics once each
	const topicInviteRows = await db
		.select({ userId: users.id, topicInviteCount: countDistinct(invites.topicId) })
		.from(invites)
		.innerJoin(topics, eq(topics.id, invites.topicId))
		.innerJoin(users, inArray(users.id, userIds))
		.where(toPendingTopicInviteFilter(JOINED_USER_INVITE_ADDRESS))
		.groupBy(users.id)

	// each user's count under their id
	return new Map(topicInviteRows.map((topicInviteRow) => [topicInviteRow.userId, topicInviteRow.topicInviteCount]))
}

// counts each user's new Transfer Offers. Topics that are offered together count once
async function loadTransferNoticeCounts(userIds: string[]): Promise<Map<string, number>> {
	const transferNoticeRows = await db
		.select({ userId: users.id, transferNoticeCount: countDistinct(topicTransferOffers.token) })
		.from(topicTransferOffers)
		.innerJoin(users, inArray(users.id, userIds))
		.where(toNewTransferNoticeFilter(JOINED_USER_INVITE_ADDRESS))
		.groupBy(users.id)

	// each user's count under their id
	return new Map(transferNoticeRows.map(({ userId, transferNoticeCount }) => [userId, transferNoticeCount]))
}
