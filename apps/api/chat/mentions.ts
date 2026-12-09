// the chat room mentions api helpers to update the badge counts

import type { ChatMention } from "@carlnotes/contracts/chat"
import { toMentionedUserIds } from "@carlnotes/contracts/chatMentions"
import { db } from "@carlnotes/db"
import { deleteRedisKeys } from "@carlnotes/db/redis"
import { chatRoomMentions, chatRoomMessages } from "@carlnotes/db/schema/chat"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { toUnseenChatMentionFilter } from "@carlnotes/db/updateCounts"
import { and, desc, eq, inArray, isNull, lt, type SQL, sql } from "drizzle-orm"
import { decryptChatText } from "./encryption"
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
	// every notified member becomes one row, inserted in a single statement
	const teamMembers = await teamMemberUsernames(teamId)
	const mentionedUserIds = new Set(toMentionedUserIds(chatMessage, teamMembers, senderId))

	// a reply notifies the replied-to user like a chat mention would
	const repliedToUserId = await toRepliedToUserId(replyToChatMessageId)
	if (
		repliedToUserId &&
		repliedToUserId !== senderId &&
		teamMembers.some((teamMember) => teamMember.userId === repliedToUserId)
	) {
		mentionedUserIds.add(repliedToUserId)
	}

	// insert all mentioned users letting the database dedup
	if (mentionedUserIds.size > 0) {
		await db
			.insert(chatRoomMentions)
			.values([...mentionedUserIds].map((userId) => ({ messageId: chatMessageId, userId })))
			.onConflictDoNothing()
	}
	return mentionedUserIds.size
}

// one unseen chat mention row, with the replied-to author resolved
type UnseenChatMentionRow = {
	topicId: string | null
	teamId: string
	chatMessageId: number
	authorUsername: string
	content: string
	repliedToUserId: string | null
}

const MENTION_PAGE_SIZE = 250

// every unseen chat mention row for this user under the given room filter, latest first
async function* loadUnseenChatMentions(
	userId: string,
	roomFilter: SQL | undefined,
): AsyncGenerator<UnseenChatMentionRow> {
	// the chat messages table again under the replied_to alias, to read each replied-to chat message's author
	const repliedChatMessages = db
		.select({ id: chatRoomMessages.id, authorUserId: chatRoomMessages.authorUserId })
		.from(chatRoomMessages)
		.as("replied_to")

	// select each unseen chat mention with its chat message and the replied-to author, latest first. a mention by a
	// blocked person, or in a message the user reported, is not shown
	let before: number | undefined
	while (true) {
		// Release a page of encrypted messages before loading older mentions.
		const rows: UnseenChatMentionRow[] = await db
			.select({
				topicId: chatRoomMessages.topicId,
				teamId: chatRoomMessages.teamId,
				chatMessageId: chatRoomMessages.id,
				authorUsername: chatRoomMessages.authorUsername,
				content: sql<string>`coalesce(${chatRoomMessages.chatMentionExcerpt}, ${chatRoomMessages.content})`,
				repliedToUserId: repliedChatMessages.authorUserId,
			})
			.from(chatRoomMentions)
			.innerJoin(chatRoomMessages, eq(chatRoomMentions.messageId, chatRoomMessages.id))
			.leftJoin(repliedChatMessages, eq(chatRoomMessages.replyToMessageId, repliedChatMessages.id))
			.where(
				and(
					toUnseenChatMentionFilter(userId),
					roomFilter,
					before === undefined ? undefined : lt(chatRoomMentions.messageId, before),
				),
			)
			.orderBy(desc(chatRoomMentions.messageId))
			.limit(MENTION_PAGE_SIZE)
		yield* rows
		if (rows.length < MENTION_PAGE_SIZE) {
			return
		}
		before = rows.at(-1)?.chatMessageId
	}
}

// one row as a ChatMention
function toChatMention(chatMentionRow: UnseenChatMentionRow, userId: string): ChatMention {
	return {
		teamId: chatMentionRow.teamId,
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
): Promise<Map<string, ChatMention[]>> {
	if (!userId || topicIds.length === 0) {
		return new Map()
	}

	// the unseen rows for these topics, and the map that groups the chat mentions by topic
	const chatMentionRows = loadUnseenChatMentions(userId, inArray(chatRoomMessages.topicId, topicIds))
	const chatMentionsByTopicId = new Map<string, ChatMention[]>()

	// group each row under its topic
	for await (const chatMentionRow of chatMentionRows) {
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

// the active team members' usernames, keyed by user id who have access to the chat room
async function teamMemberUsernames(teamId: string): Promise<{ userId: string; username: string }[]> {
	return db
		.select({ userId: users.id, username: users.username })
		.from(teamMembers)
		.innerJoin(users, eq(users.id, teamMembers.userId))
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
}

/**
 Returns unseen chat mention mapped to a team id for this user.
 */
export async function loadTeamChatMentions(
	userId: string | null,
	teamIds: string[],
): Promise<Map<string, ChatMention[]>> {
	if (!userId || teamIds.length === 0) {
		return new Map()
	}

	// the unseen rows in these teams' own chat rooms, and the map that groups the chat mentions by team
	const chatMentionRows = loadUnseenChatMentions(
		userId,
		and(isNull(chatRoomMessages.topicId), inArray(chatRoomMessages.teamId, teamIds)),
	)
	const chatMentionsByTeamId = new Map<string, ChatMention[]>()

	// group each row under its team
	for await (const chatMentionRow of chatMentionRows) {
		const chatMentions = chatMentionsByTeamId.get(chatMentionRow.teamId) ?? []
		chatMentions.push(toChatMention(chatMentionRow, userId))
		chatMentionsByTeamId.set(chatMentionRow.teamId, chatMentions)
	}
	return chatMentionsByTeamId
}
