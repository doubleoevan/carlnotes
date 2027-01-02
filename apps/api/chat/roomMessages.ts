// the read path for a team's chat room: loading chat messages, their link preview cards, and the deduped SSE delta
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import type { ChatLinkPreview, ChatRoomMessage } from "@carlnotes/contracts/chat"
import { db } from "@carlnotes/db"
import { chatRoomAttachments, chatRoomMessages } from "@carlnotes/db/schema/chat"
import { users } from "@carlnotes/db/schema/users"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { decryptChatText } from "@carlnotes/server/privateText"
import { and, asc, desc, eq, gt, inArray, lt } from "drizzle-orm"
import { loadChatLinkPreviews } from "./linkPreviews"
import { toTopicFilter } from "./roomAccess"

// Bound concurrent stream reads across all rooms on this instance.
export const runChatRoomRead = createConcurrencyLimiter(8)

// how many chat messages one load returns. a page this long may have another above it
export const CHAT_ROOM_LOAD_LIMIT = 500

/** One page of the chat room's chat messages, decrypted, earliest first. */
export async function loadChatRoomMessages(
	topicId: string | null,
	teamId: string,
	afterChatMessageId: number,
	beforeChatMessageId?: number,
): Promise<ChatRoomMessage[]> {
	// the latest chat messages under a limit, reversed back into id order. the author avatar is null for carl or a closed account
	const latestChatMessageRows = await db
		.select({
			chatMessage: chatRoomMessages,
			authorAvatarSource: users.avatarSource,
			authorAvatarKey: users.avatarKey,
		})
		.from(chatRoomMessages)
		.leftJoin(users, eq(users.id, chatRoomMessages.authorUserId))
		.where(
			and(
				toTopicFilter(chatRoomMessages.topicId, topicId),
				eq(chatRoomMessages.teamId, teamId),
				gt(chatRoomMessages.id, afterChatMessageId),
				beforeChatMessageId === undefined ? undefined : lt(chatRoomMessages.id, beforeChatMessageId),
			),
		)
		.orderBy(desc(chatRoomMessages.id))
		.limit(CHAT_ROOM_LOAD_LIMIT)
	const chatMessageRows = latestChatMessageRows
		.reverse()
		.map(({ chatMessage, authorAvatarSource, authorAvatarKey }) => ({
			...chatMessage,
			authorAvatarSource,
			authorAvatarVersion: toAvatarVersion({ avatarSource: authorAvatarSource, avatarKey: authorAvatarKey }),
		}))

	// each chat message's shared files, fetched once for only the loaded chat messages
	const attachmentRows =
		chatMessageRows.length === 0
			? []
			: await db
					.select({
						id: chatRoomAttachments.id,
						chatMessageId: chatRoomAttachments.messageId,
						kind: chatRoomAttachments.kind,
						name: chatRoomAttachments.name,
					})
					.from(chatRoomAttachments)
					.where(
						and(
							toTopicFilter(chatRoomAttachments.topicId, topicId),
							inArray(
								chatRoomAttachments.messageId,
								chatMessageRows.map((chatMessageRow) => chatMessageRow.id),
							),
						),
					)
					.orderBy(asc(chatRoomAttachments.createdAt))

	// a chat message may share several attachments, so each one's files map to its id in the order they were stored
	const attachmentsByMessageId = new Map<number, typeof attachmentRows>()
	for (const attachmentRow of attachmentRows) {
		attachmentsByMessageId.set(attachmentRow.chatMessageId, [
			...(attachmentsByMessageId.get(attachmentRow.chatMessageId) ?? []),
			attachmentRow,
		])
	}

	// each chat message's text, decrypted once for both the link lookup and the chat message itself
	const contentByChatMessageId = new Map(
		chatMessageRows.map((chatMessageRow) => [chatMessageRow.id, decryptChatText(chatMessageRow.content) ?? ""]),
	)

	// the stored link preview for each chat message's first link, looked up once for the whole batch
	const linkPreviewsByMessageId = await loadChatLinkPreviews(contentByChatMessageId)

	// decrypted chat messages for the team member reading them
	return chatMessageRows.map((chatMessageRow) => {
		const messageAttachments = attachmentsByMessageId.get(chatMessageRow.id) ?? []
		return {
			id: chatMessageRow.id,
			authorUserId: chatMessageRow.authorUserId,
			authorUsername: chatMessageRow.authorUsername,
			authorAvatarSource: chatMessageRow.authorAvatarSource,
			authorAvatarVersion: chatMessageRow.authorAvatarVersion,
			replyToChatMessageId: chatMessageRow.replyToMessageId,
			content: contentByChatMessageId.get(chatMessageRow.id) ?? "",
			createdAt: chatMessageRow.createdAt.toISOString(),
			isSpoken: chatMessageRow.isSpoken,
			attachments: messageAttachments.map((attachmentRow) => ({
				id: attachmentRow.id,
				kind: attachmentRow.kind,
				name: attachmentRow.name,
			})),
			linkPreviews: linkPreviewsByMessageId.get(chatMessageRow.id) ?? [],
		}
	})
}

/**
 * The link preview cards for a few of a chat room's chat messages by id, keyed by chat message id.
 * The link preview poll reads only these instead of the whole chat room,
 * so a card loading after a post costs one small query, not a reload.
 */
export async function loadChatRoomMessageLinkPreviews(
	topicId: string | null,
	teamId: string,
	chatMessageIds: number[],
): Promise<Record<number, ChatLinkPreview[]>> {
	// no ids asked for needs no query
	if (chatMessageIds.length === 0) {
		return {}
	}

	// only the asked-for chat messages, scoped to the chat room, decrypted for their own link lookup
	const chatMessageRows = await db
		.select({ id: chatRoomMessages.id, content: chatRoomMessages.content })
		.from(chatRoomMessages)
		.where(
			and(
				toTopicFilter(chatRoomMessages.topicId, topicId),
				eq(chatRoomMessages.teamId, teamId),
				inArray(chatRoomMessages.id, chatMessageIds),
			),
		)
	const contentByChatMessageId = new Map(chatMessageRows.map((row) => [row.id, decryptChatText(row.content) ?? ""]))

	// the stored cards for those chat messages' links, as a plain object the client merges by id
	const linkPreviewsByMessageId = await loadChatLinkPreviews(contentByChatMessageId)
	return Object.fromEntries(linkPreviewsByMessageId)
}

// the chat message ids from a link preview query's comma-separated list, kept to numbers and bounded
export function toChatMessageIds(idsParam: string | undefined): number[] {
	return (idsParam ?? "")
		.split(",")
		.map((id) => Number(id))
		.filter((id) => Number.isInteger(id) && id > 0)
		.slice(0, MESSAGE_PREVIEW_POLL_LIMIT)
}

// how many chat messages one link preview poll may ask about
const MESSAGE_PREVIEW_POLL_LIMIT = 20

// the delta fetches in progress, keyed by topic, team, cursor, and the notified chat message id
const chatRoomDeltasByKey = new Map<string, Promise<ChatRoomMessage[]>>()

// one notification's delta, fetched once for every stream of the chat room on this instance
export function loadChatRoomDeltas(
	topicId: string | null,
	teamId: string,
	afterChatMessageId: number,
	chatMessageId: number,
): Promise<ChatRoomMessage[]> {
	// the notified id keys the fetch too, so a later notification never reuses a stale snapshot
	const key = `${topicId ?? "team"}:${teamId}:${afterChatMessageId}:${chatMessageId}`
	const pendingChatMessages = chatRoomDeltasByKey.get(key)
	if (pendingChatMessages) {
		return pendingChatMessages
	}

	// the fetch clears its slot when it settles
	const chatRoomDeltas = runChatRoomRead(() => loadChatRoomMessages(topicId, teamId, afterChatMessageId)).finally(() =>
		chatRoomDeltasByKey.delete(key),
	)
	chatRoomDeltasByKey.set(key, chatRoomDeltas)
	return chatRoomDeltas
}
