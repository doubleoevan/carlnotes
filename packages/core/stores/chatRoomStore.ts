// the state of the user's chat rooms and their chat mention badge counts
import { type ChatMention, type ChatRoom, toChatMentionCount } from "@carlnotes/contracts/chat"
import { toStoreListeners } from "./storeListeners"

// the chat rooms that the user opened this session
const openedChatRoomKeys = new Set<string>()
// the chat rooms that the chat panel last read
let chatRooms: ChatRoom[] = []
// Count mentions from pages that have not loaded yet.
let unloadedTopicMentionCount = 0
let unloadedTeamMentionCount = 0
// the cursor of the older topic chat rooms, or null once every chat room is read
let nextChatRoomsCursor: string | null = null
// the open topics whose chat rooms the last read asked for
let lastReadOpenTopicIds: string[] = []
let lastReadOpenTeamIds: string[] = []
// whether the last chat room read failed
let hasChatRoomsLoadFailed = false
const { publish, useStoreVersion } = toStoreListeners()

// a chat room's key. the team's own chat room takes "team" in the topic slot, like the chat stream keys
function toChatRoomKey(topicId: string | null, teamId: string): string {
	return `${topicId ?? "team"}:${teamId}`
}

/**
 * Marks a chat room opened, which clears its badges everywhere they show.
 */
export function markChatRoomOpened(topicId: string | null, teamId: string): void {
	openedChatRoomKeys.add(toChatRoomKey(topicId, teamId))
	publish()
}

/**
 * Replaces the chat rooms with the first page that the chat panel last read, the cursor of the page after it, and the
 * open topics that the read asked for.
 */
export function setChatRooms(
	updatedChatRooms: ChatRoom[],
	{
		nextCursor = null,
		openTopicIds = [],
		openTeamIds = [],
		topicMentionCount = 0,
		teamMentionCount = 0,
	}: {
		nextCursor?: string | null
		openTopicIds?: string[]
		openTeamIds?: string[]
		topicMentionCount?: number
		teamMentionCount?: number
	} = {},
): void {
	// Reset counts and cursors to the newest page.
	chatRooms = withTeamMembers(updatedChatRooms)
	unloadedTopicMentionCount = Math.max(0, topicMentionCount - countRoomMentions(updatedChatRooms, "topic"))
	unloadedTeamMentionCount = Math.max(0, teamMentionCount - countRoomMentions(updatedChatRooms, "team"))
	nextChatRoomsCursor = nextCursor

	// Remember requested rooms even when the account has no access.
	lastReadOpenTopicIds = openTopicIds
	lastReadOpenTeamIds = openTeamIds
	hasChatRoomsLoadFailed = false
	publish()
}

/**
 * Adds a page of older chat rooms to the ones already read. A chat room on both stays once, as first read.
 */
export function addChatRooms(olderChatRooms: ChatRoom[], nextCursor: string | null): void {
	const listedChatRoomKeys = new Set(chatRooms.map((chatRoom) => toChatRoomKey(chatRoom.topicId, chatRoom.teamId)))
	const addedChatRooms = olderChatRooms.filter(
		(chatRoom) => !listedChatRoomKeys.has(toChatRoomKey(chatRoom.topicId, chatRoom.teamId)),
	)
	// Subtract newly visible previews once, even when pages overlap.
	chatRooms = withTeamMembers([...chatRooms, ...addedChatRooms])
	unloadedTopicMentionCount = nextCursor
		? Math.max(0, unloadedTopicMentionCount - countRoomMentions(addedChatRooms, "topic"))
		: 0
	// Keep Team counts separate from the Profile row.
	unloadedTeamMentionCount = nextCursor
		? Math.max(0, unloadedTeamMentionCount - countRoomMentions(addedChatRooms, "team"))
		: 0
	nextChatRoomsCursor = nextCursor
	publish()
}

// Count visible previews with the older messages they represent.
function countRoomMentions(rooms: ChatRoom[], group: "team" | "topic") {
	return rooms.reduce(
		(count, room) =>
			(room.topicId === null) === (group === "team") ? count + toChatMentionCount(room.chatMentions) : count,
		0,
	)
}

/** Include older rooms only in the badge group they belong to. */
export function useChatMentionCount(visibleMentions: ChatMention[], group: "team" | "topic" | "all" = "all") {
	useStoreVersion()
	return (
		toChatMentionCount(visibleMentions) +
		(group === "team" ? 0 : unloadedTopicMentionCount) +
		(group === "topic" ? 0 : unloadedTeamMentionCount)
	)
}

// share the team chat room's member list with its topic chat rooms
function withTeamMembers(listedChatRooms: ChatRoom[]): ChatRoom[] {
	const teamChatRoomByTeamId = new Map(
		listedChatRooms
			.filter((chatRoom) => chatRoom.topicId === null)
			.map((teamChatRoom) => [teamChatRoom.teamId, teamChatRoom]),
	)
	return listedChatRooms.map((chatRoom) => {
		const { chatRoomMembers, additionalMemberCount } = teamChatRoomByTeamId.get(chatRoom.teamId) ?? chatRoom
		return { ...chatRoom, chatRoomMembers, additionalMemberCount }
	})
}

/**
 * Returns the cursor of the older chat rooms, or null once every chat room is read.
 */
export function toNextChatRoomsCursor(): string | null {
	return nextChatRoomsCursor
}

/**
 * Returns the cursor of the older chat rooms, and re-renders the caller when it changes.
 */
export function useNextChatRoomsCursor(): string | null {
	useStoreVersion()
	return nextChatRoomsCursor
}

/**
 * Returns whether the chat rooms read so far would include a topic's chat room if the user has one, and re-renders the
 * caller when that changes.
 */
export function useHasReadTopicChatRooms(topicId: string | null | undefined): boolean {
	useStoreVersion()

	// a topic's room is known once every page is read, a read asked for the topic, or its room is listed
	return (
		!topicId ||
		nextChatRoomsCursor === null ||
		lastReadOpenTopicIds.includes(topicId) ||
		chatRooms.some((chatRoom) => chatRoom.topicId === topicId)
	)
}

/** Tell the caller whether a page read already checked this team's membership. */
export function useHasReadTeamChatRoom(teamId: string | null | undefined): boolean {
	useStoreVersion()

	// A missing team is known only once requested or after the last page.
	return (
		!teamId ||
		nextChatRoomsCursor === null ||
		lastReadOpenTeamIds.includes(teamId) ||
		chatRooms.some((room) => room.teamId === teamId)
	)
}

/**
 * Records a chat room read that failed, keeping the rooms last read on screen. The open topics it asked for count as
 * read, so nothing waits on their chat rooms.
 */
export function markChatRoomsLoadFailed(openTopicIds: string[] = [], openTeamIds: string[] = []): void {
	hasChatRoomsLoadFailed = true

	// Remember requested rooms even when the account has no access.
	lastReadOpenTopicIds = openTopicIds
	lastReadOpenTeamIds = openTeamIds
	publish()
}

/**
 * Returns whether the last chat room read failed, and re-renders the caller when it changes.
 */
export function useHasChatRoomsLoadFailed(): boolean {
	useStoreVersion()
	return hasChatRoomsLoadFailed
}

/**
 * Clears the previous account's rooms, mention excerpts, and opened-room state.
 */
export function resetChatRooms(): void {
	// clear account-owned rooms and mention state
	chatRooms = []
	unloadedTopicMentionCount = 0
	unloadedTeamMentionCount = 0
	nextChatRoomsCursor = null
	lastReadOpenTopicIds = []
	lastReadOpenTeamIds = []
	hasChatRoomsLoadFailed = false

	// Retire the previous account's opened rooms.
	openedChatRoomKeys.clear()
	publish()
}

/**
 * The unopened chat mentions waiting on a topic from the chat rooms the panel last read.
 */
export function useTopicMentions(topicId: string): ChatMention[] {
	useStoreVersion()
	const chatMentions = chatRooms
		.filter((chatRoom) => chatRoom.topicId === topicId)
		.flatMap((chatRoom) => chatRoom.chatMentions)
	return chatMentions.filter((mention) => !openedChatRoomKeys.has(toChatRoomKey(topicId, mention.teamId)))
}

/**
 * The unopened chat mentions waiting on a team, from the chat rooms the panel last read.
 */
export function useTeamMentions(teamId: string): ChatMention[] {
	useStoreVersion()
	const chatRoom = chatRooms.find((chatRoom) => chatRoom.teamId === teamId && chatRoom.topicId === null)
	return openedChatRoomKeys.has(toChatRoomKey(null, teamId)) ? [] : (chatRoom?.chatMentions ?? [])
}

/**
 * The chat rooms the panel last read, each with the chat mentions still waiting in it.
 * Every consumer reads its chat rooms and its badges from here, which clears the badges when its chat
 * room is opened instead of on the next poll.
 */
export function useChatRooms(): ChatRoom[] {
	useStoreVersion()
	return toChatRooms()
}

/**
 * The chat rooms useChatRooms returns, read without the subscription outside a component.
 */
export function toChatRooms(): ChatRoom[] {
	return chatRooms.map((chatRoom) =>
		openedChatRoomKeys.has(toChatRoomKey(chatRoom.topicId, chatRoom.teamId))
			? { ...chatRoom, chatMentions: [] }
			: chatRoom,
	)
}

/**
 * The unopened chat mentions waiting in topic chat rooms.
 */
export function useAllTopicChatMentions(): ChatMention[] {
	useStoreVersion()
	return toChatRooms().flatMap((chatRoom) => (chatRoom.topicId === null ? [] : chatRoom.chatMentions))
}

/**
 * The unopened chat mentions waiting in team chat rooms.
 */
export function useAllTeamChatMentions(): ChatMention[] {
	useStoreVersion()
	return toChatRooms().flatMap((chatRoom) => (chatRoom.topicId === null ? chatRoom.chatMentions : []))
}

/** Every unopened chat mention the user has. */
export function useAllChatMentions(): ChatMention[] {
	useStoreVersion()
	return chatRooms.flatMap((chatRoom) =>
		openedChatRoomKeys.has(toChatRoomKey(chatRoom.topicId, chatRoom.teamId)) ? [] : chatRoom.chatMentions,
	)
}

/**
 * Returns the user’s earliest unseen chat mention across the supplied chat rooms.
 */
export function toFirstChatMention(chatMentions: ChatMention[]): ChatMention | undefined {
	// compare the message ids across mentions
	let firstChatMention: ChatMention | undefined
	for (const chatMention of chatMentions) {
		const chatMessageId = chatMention.firstUnseenChatMessageId ?? chatMention.chatMessageId
		if (!firstChatMention || chatMessageId < firstChatMention.chatMessageId) {
			// remember the earliest mention
			firstChatMention = chatMessageId === chatMention.chatMessageId ? chatMention : { ...chatMention, chatMessageId }
		}
	}
	return firstChatMention
}
