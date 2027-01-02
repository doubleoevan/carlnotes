// which of a chat room's loaded messages one user sees: not the ones they reported, and not the ones by people they
// blocked. the room's messages load once for every user, so the user's own filter runs after the load
import type { ChatRoomMessage } from "@carlnotes/contracts/chat"
import { loadReportedSubjectIds } from "../report/reports"
import { loadUserBlockedIds } from "../userBlocks"
import { CHAT_ROOM_LOAD_LIMIT, runChatRoomRead } from "./roomMessages"

// Ignore Carl and closed accounts and check each human author at most once per batch.
function toRoomAuthorIds(messages: ChatRoomMessage[]): string[] {
	return [...new Set(messages.flatMap((message) => (message.authorUserId ? [message.authorUserId] : [])))]
}

/** Keep at most one room page of recent authors between serialized deliveries. */
export function createRoomAuthorBlocks(userId: string) {
	const seenAuthorIds = new Set<string>()
	let blockedAuthorIds = new Set<string>()
	async function refresh(): Promise<void> {
		if (seenAuthorIds.size) {
			blockedAuthorIds = await runChatRoomRead(() => loadUserBlockedIds(userId, [...seenAuthorIds]))
		}
	}
	// Check a new author before the first message from them can be delivered.
	async function forMessages(messages: ChatRoomMessage[]): Promise<Set<string>> {
		const authorIds = toRoomAuthorIds(messages)
		const newAuthorIds = authorIds.filter((id) => !seenAuthorIds.has(id))
		if (newAuthorIds.length) {
			// Remember the result until the next heartbeat.
			const newBlockedAuthorIds = await runChatRoomRead(() => loadUserBlockedIds(userId, newAuthorIds))
			for (const id of newBlockedAuthorIds) {
				blockedAuthorIds.add(id)
			}
		}
		// Keep recent authors together so a heartbeat refresh stays bounded.
		for (const id of authorIds) {
			seenAuthorIds.delete(id)
			seenAuthorIds.add(id)
		}
		// Evicted authors will be looked up again before their next delivery.
		while (seenAuthorIds.size > CHAT_ROOM_LOAD_LIMIT) {
			const oldestAuthorId = seenAuthorIds.values().next().value
			if (oldestAuthorId === undefined) {
				break
			}
			seenAuthorIds.delete(oldestAuthorId)
			blockedAuthorIds.delete(oldestAuthorId)
		}
		// Each delivered batch is limited to one room page.
		return blockedAuthorIds
	}
	return { refresh, forMessages }
}

/**
 * Returns the messages a user sees from a loaded batch, leaving out their reported messages and their blocked
 * people's. A reply to a hidden message keeps its reply marker.
 */
export async function toVisibleChatRoomMessages(
	userId: string,
	chatMessages: ChatRoomMessage[],
	// the user's blocked people if the caller holds them, which saves the read
	knownUserBlockedIds?: Set<string>,
): Promise<ChatRoomMessage[]> {
	if (chatMessages.length === 0) {
		return chatMessages
	}

	// the user's reported message ids among this batch, and the people they blocked
	const [reportedChatMessageIds, blockedUserIds] = await Promise.all([
		loadReportedSubjectIds(
			userId,
			"chatMessage",
			chatMessages.map((chatMessage) => String(chatMessage.id)),
		),
		knownUserBlockedIds ?? loadUserBlockedIds(userId, toRoomAuthorIds(chatMessages)),
	])
	if (reportedChatMessageIds.size === 0 && blockedUserIds.size === 0) {
		return chatMessages
	}

	// keep what the user has not hidden
	return toNotUserBlockedChatRoomMessages(
		chatMessages.filter((chatMessage) => !reportedChatMessageIds.has(String(chatMessage.id))),
		blockedUserIds,
	)
}

/**
 * Returns the messages not written by the user's blocked people.
 */
export function toNotUserBlockedChatRoomMessages(
	chatMessages: ChatRoomMessage[],
	blockedUserIds: Set<string>,
): ChatRoomMessage[] {
	if (blockedUserIds.size === 0) {
		return chatMessages
	}
	return chatMessages.filter(
		(chatMessage) => chatMessage.authorUserId === null || !blockedUserIds.has(chatMessage.authorUserId),
	)
}
