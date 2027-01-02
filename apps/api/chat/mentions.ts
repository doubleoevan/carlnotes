// the chat room mentions api helpers to update the badge counts

import type { ChatMention } from "@carlnotes/contracts/chat"
import { hasAllMention, toMentionedNormalizedUsernames, toMentionedUserIds } from "@carlnotes/contracts/chatMentions"
import { db } from "@carlnotes/db"
import { deleteRedisKeys } from "@carlnotes/db/redis"
import { chatRoomMentions, chatRoomMessages } from "@carlnotes/db/schema/chat"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { toUnseenChatMentionFilter } from "@carlnotes/db/updateCounts"
import { decryptChatText } from "@carlnotes/server/privateText"
import {
	and,
	desc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	ne,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm"
import { toTopicFilter } from "./roomAccess"

// how much of the chat message the badge tooltip shows
export const CHAT_MENTION_EXCERPT_LENGTH = 120

/**
 * The chat mention rows a chat message writes: one per team member the chat message names, plus the author of the replied-to chat message.
 * Carl does not have a team member row, and the room-wide @all reaches every team member without naming them.
 * Returns how many members the message mentioned.
 */
export async function saveChatMentions(
	teamId: string,
	senderId: string,
	chatMessageId: number,
	chatMessage: string,
	replyToChatMessageId: number | null,
): Promise<number> {
	// A room-wide mention already includes the author of any reply.
	if (hasAllMention(chatMessage)) {
		return saveAllChatMentions(teamId, senderId, chatMessageId)
	}

	// the members that the message names or replies to
	const repliedToUserId = await toRepliedToUserId(replyToChatMessageId)
	const teamMembers = await loadAddressedTeamMembers({ teamId, chatMessage, repliedToUserId })

	// Every named member becomes one row, inserted in a single statement
	const mentionedUserIds = new Set(toMentionedUserIds(chatMessage, teamMembers, senderId))

	// a reply notifies the replied-to user like a chat mention would
	if (
		repliedToUserId &&
		repliedToUserId !== senderId &&
		teamMembers.some((teamMember) => teamMember.userId === repliedToUserId)
	) {
		mentionedUserIds.add(repliedToUserId)
	}

	// Save the few explicitly addressed members together.
	await insertChatMentions(chatMessageId, [...mentionedUserIds])
	return mentionedUserIds.size
}

const CHAT_MENTION_BATCH_SIZE = 500

// Read active recipients in primary key order and finish each insert before continuing.
async function saveAllChatMentions(teamId: string, senderId: string, chatMessageId: number) {
	let afterUserId: string | undefined
	let mentionedUserCount = 0
	while (true) {
		// Select recipient IDs and exclude the sender.
		const recipients: { userId: string }[] = await db
			.select({ userId: teamMembers.userId })
			.from(teamMembers)
			.where(
				and(
					eq(teamMembers.teamId, teamId),
					eq(teamMembers.isActive, true),
					ne(teamMembers.userId, senderId),
					afterUserId === undefined ? undefined : gt(teamMembers.userId, afterUserId),
				),
			)
			.orderBy(teamMembers.userId)
			.limit(CHAT_MENTION_BATCH_SIZE)

		// Count addressed members even on a retry that skips previously inserted rows.
		await insertChatMentions(
			chatMessageId,
			recipients.map(({ userId }) => userId),
		)
		mentionedUserCount += recipients.length
		if (recipients.length < CHAT_MENTION_BATCH_SIZE) {
			return mentionedUserCount
		}
		afterUserId = recipients.at(-1)?.userId
	}
}

// Keep retries safe for named recipients and each page of a room-wide mention.
async function insertChatMentions(messageId: number, userIds: string[]) {
	if (userIds.length) {
		await db
			.insert(chatRoomMentions)
			.values(userIds.map((userId) => ({ messageId, userId })))
			.onConflictDoNothing()
	}
}

// one unseen chat mention row, with the replied-to author resolved
type UnseenChatMentionRow = {
	topicId: string | null
	teamId: string
	chatMessageId: number
	authorUsername: string
	content: string
	repliedToUserId: string | null
	// how many mentions are unseen, where this one sits among them, and the first unseen message
	unseenMentionCount: number
	position: number
	firstUnseenChatMessageId: number
}

const MAX_CHAT_MENTION_PREVIEWS = 4

type MentionRoomPage = { limit: number; before?: number }

// rank only ids and counts before loading any encrypted text
async function loadUnseenChatMentions(userId: string, chatRoomFilter: SQL | undefined, roomPage?: MentionRoomPage) {
	// Apply blocks and reports before choosing either the page or the previews.
	const unseen = db.$with("unseen").as(
		db
			.select({
				id: chatRoomMessages.id,
				teamId: chatRoomMessages.teamId,
				topicId: chatRoomMessages.topicId,
			})
			.from(chatRoomMentions)
			.innerJoin(chatRoomMessages, eq(chatRoomMentions.messageId, chatRoomMessages.id))
			.where(and(toUnseenChatMentionFilter(userId), chatRoomFilter)),
	)

	// Order rooms by their newest message, keeping older mentions in the count across a cursor.
	const newestId = sql<number>`max(${unseen.id})`
	const mentionedRooms = roomPage
		? db
				.select({
					topicId: unseen.topicId,
					teamId: unseen.teamId,
					roomCount: sql<number>`count(*) over ()`.as("room_count"),
					mentionCount: sql<number>`sum(count(*)) over ()`.as("mention_count"),
				})
				.from(unseen)
				.groupBy(unseen.teamId, unseen.topicId)
				.having(roomPage.before ? lt(newestId, roomPage.before) : undefined)
				.orderBy(desc(newestId))
				.limit(roomPage.limit)
				.as("mentioned_rooms")
		: undefined

	// Rank the ids inside the selected rooms before fetching text.
	const chatRoomPartition = sql`partition by ${unseen.teamId}, ${unseen.topicId}`
	const rankedIds = db
		.select({
			id: unseen.id,
			mentionCount: mentionedRooms?.mentionCount ?? sql<number>`0`.as("mention_count"),
			roomCount: mentionedRooms?.roomCount ?? sql<number>`0`.as("room_count"),
			firstUnseenChatMessageId: sql<number>`min(${unseen.id}) over (${chatRoomPartition})`
				.mapWith(Number)
				.as("first_unseen_chat_message_id"),
			unseenMentionCount: sql<number>`count(*) over (${chatRoomPartition})`.mapWith(Number).as("unseen_mention_count"),
			position: sql<number>`row_number() over (${chatRoomPartition} order by ${unseen.id} desc)`
				.mapWith(Number)
				.as("position"),
		})
		.from(unseen)

	// Leave reads scoped by topic or team on their existing set of rooms.
	if (mentionedRooms) {
		rankedIds.innerJoin(
			mentionedRooms,
			and(eq(mentionedRooms.teamId, unseen.teamId), eq(mentionedRooms.topicId, unseen.topicId)),
		)
	}
	const rankedChatMentions = rankedIds.as("ranked_chat_mentions")

	// resolve replies and legacy messages only for the newest previews
	const repliedChatMessages = db
		.select({ id: chatRoomMessages.id, authorUserId: chatRoomMessages.authorUserId })
		.from(chatRoomMessages)
		.as("replied_to")
	const rows = await db
		.with(unseen)
		.select({
			roomCount: rankedChatMentions.roomCount,
			mentionCount: rankedChatMentions.mentionCount,
			topicId: chatRoomMessages.topicId,
			teamId: chatRoomMessages.teamId,
			chatMessageId: chatRoomMessages.id,
			authorUsername: chatRoomMessages.authorUsername,
			content: sql<string>`coalesce(${chatRoomMessages.chatMentionExcerpt},${chatRoomMessages.content})`,
			repliedToUserId: repliedChatMessages.authorUserId,
			unseenMentionCount: rankedChatMentions.unseenMentionCount,
			position: rankedChatMentions.position,
			firstUnseenChatMessageId: rankedChatMentions.firstUnseenChatMessageId,
		})
		.from(rankedChatMentions)
		.innerJoin(chatRoomMessages, eq(rankedChatMentions.id, chatRoomMessages.id))
		.leftJoin(repliedChatMessages, eq(chatRoomMessages.replyToMessageId, repliedChatMessages.id))
		.where(lte(rankedChatMentions.position, MAX_CHAT_MENTION_PREVIEWS))
		.orderBy(desc(chatRoomMessages.id))

	// Continue after the last room's newest id, regardless of where its fourth preview falls.
	const nextMentionId =
		roomPage && Number(rows[0]?.roomCount) > roomPage.limit
			? (rows.findLast((row) => row.position === 1)?.chatMessageId ?? null)
			: null
	return { rows, nextMentionId }
}

// one row as a ChatMention
function toChatMention(chatMentionRow: UnseenChatMentionRow, userId: string): ChatMention {
	return {
		teamId: chatMentionRow.teamId,
		...(chatMentionRow.position === 1 && chatMentionRow.unseenMentionCount > MAX_CHAT_MENTION_PREVIEWS
			? {
					additionalMentionCount: chatMentionRow.unseenMentionCount - MAX_CHAT_MENTION_PREVIEWS,
					firstUnseenChatMessageId: chatMentionRow.firstUnseenChatMessageId,
				}
			: {}),
		chatMessageId: chatMentionRow.chatMessageId,
		authorUsername: chatMentionRow.authorUsername,
		isReply: chatMentionRow.repliedToUserId === userId,
		excerpt: (decryptChatText(chatMentionRow.content) ?? "").slice(0, CHAT_MENTION_EXCERPT_LENGTH),
	}
}

/**
 * Returns unseen chat mention mapped to a topic id for this user.
 */
export async function loadTopicChatMentions(
	userId: string | null,
	topicIds: string[],
	roomIds?: string[],
): Promise<Map<string, ChatMention[]>> {
	if (!userId || topicIds.length === 0) {
		return new Map()
	}

	return toChatMentionsByTopicId(
		(
			await loadUnseenChatMentions(
				userId,
				and(
					inArray(chatRoomMessages.topicId, topicIds),
					roomIds ? inArray(sql`${chatRoomMessages.topicId} || ':' || ${chatRoomMessages.teamId}`, roomIds) : undefined,
				),
			)
		).rows,
		userId,
	)
}

/**
 * Return one page of mentioned topic rooms and the boundary for older rooms.
 */
export async function loadTeamTopicChatMentions(
	userId: string,
	teamIds: SQLWrapper | string[],
	limit: number,
	before?: number,
	roomFilter?: SQL,
) {
	const { rows, nextMentionId } = await loadUnseenChatMentions(
		userId,
		and(isNotNull(chatRoomMessages.topicId), inArray(chatRoomMessages.teamId, teamIds), roomFilter),
		{ limit, before },
	)
	return {
		mentionsByTopicId: toChatMentionsByTopicId(rows, userId),
		nextMentionId,
		topicMentionCount: Number(rows[0]?.mentionCount ?? 0),
	}
}

// group unseen chat mention rows by topic
function toChatMentionsByTopicId(chatMentionRows: UnseenChatMentionRow[], userId: string): Map<string, ChatMention[]> {
	const chatMentionsByTopicId = new Map<string, ChatMention[]>()

	// group each row under its topic
	for (const chatMentionRow of chatMentionRows) {
		// skip a chat mention with no topic, from a team's own chat room
		if (chatMentionRow.topicId === null) {
			continue
		}

		// add the row under its topic
		const chatMentions = chatMentionsByTopicId.get(chatMentionRow.topicId) ?? []
		chatMentions.push(toChatMention(chatMentionRow, userId))
		chatMentionsByTopicId.set(chatMentionRow.topicId, chatMentions)
	}
	return chatMentionsByTopicId
}

/**
 * Returns the Redis key that the user's unseen chat mention count is cached under.
 */
export function toUnseenChatMentionCountKey(userId: string): string {
	return `unseen-chat-mention-count:${userId}`
}

/**
 * Saves a user's chat mentions in one chat room as seen and deletes the user's cached unseen count.
 */
export async function saveSeenChatMentions(userId: string, topicId: string | null, teamId: string): Promise<void> {
	// the chat room messages for a topic or team chat
	const chatRoomMessageIds = db
		.select({ id: chatRoomMessages.id })
		.from(chatRoomMessages)
		.where(and(toTopicFilter(chatRoomMessages.topicId, topicId), eq(chatRoomMessages.teamId, teamId)))

	// save the seen at date for the chat room mentions that match the chat message ids
	await db
		.update(chatRoomMentions)
		.set({ seenAt: new Date() })
		.where(
			and(
				eq(chatRoomMentions.userId, userId),
				isNull(chatRoomMentions.seenAt),
				inArray(chatRoomMentions.messageId, chatRoomMessageIds),
			),
		)

	// delete the user's cached unseen count
	await deleteRedisKeys(toUnseenChatMentionCountKey(userId))
}

// the user id of the author that a chat message was replied to or null for @carl
async function toRepliedToUserId(replyToChatMessageId: number | null): Promise<string | null> {
	if (!replyToChatMessageId) {
		return null
	}
	const [repliedTo] = await db
		.select({ authorUserId: chatRoomMessages.authorUserId })
		.from(chatRoomMessages)
		.where(eq(chatRoomMessages.id, replyToChatMessageId))

	// return the chat message author or null for carl
	return repliedTo?.authorUserId ?? null
}

// a chat message in a team's chat room, and the author it replies to if that is a person
type LoadAddressedTeamMembersOptions = { teamId: string; chatMessage: string; repliedToUserId: string | null }

// Read only the active team members the message names and the
// author it replies to. a message that addresses nobody reads nothing
async function loadAddressedTeamMembers({
	teamId,
	chatMessage,
	repliedToUserId,
}: LoadAddressedTeamMembersOptions): Promise<{ userId: string; username: string }[]> {
	const normalizedUsernames = toMentionedNormalizedUsernames(chatMessage)
	if (normalizedUsernames.length === 0 && !repliedToUserId) {
		return []
	}

	// only active members have access to the chat room
	const addressedMemberFilter = or(
		inArray(users.usernameNormalized, normalizedUsernames),
		repliedToUserId ? eq(users.id, repliedToUserId) : undefined,
	)
	return db
		.select({ userId: users.id, username: users.username })
		.from(teamMembers)
		.innerJoin(users, eq(users.id, teamMembers.userId))
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true), addressedMemberFilter))
}

/**
 Returns unseen chat mention mapped to a team id for this user.
 */
export async function loadTeamChatMentions(
	userId: string | null,
	teamIds: SQLWrapper | string[],
): Promise<Map<string, ChatMention[]>> {
	if (!userId || (Array.isArray(teamIds) && teamIds.length === 0)) {
		return new Map()
	}

	// the unseen rows in these teams' own chat rooms, and the map that groups the chat mentions by team
	const { rows: chatMentionRows } = await loadUnseenChatMentions(
		userId,
		and(isNull(chatRoomMessages.topicId), inArray(chatRoomMessages.teamId, teamIds)),
	)
	const chatMentionsByTeamId = new Map<string, ChatMention[]>()

	// group each row under its team
	for (const chatMentionRow of chatMentionRows) {
		const chatMentions = chatMentionsByTeamId.get(chatMentionRow.teamId) ?? []
		chatMentions.push(toChatMention(chatMentionRow, userId))
		chatMentionsByTeamId.set(chatMentionRow.teamId, chatMentions)
	}
	return chatMentionsByTeamId
}
