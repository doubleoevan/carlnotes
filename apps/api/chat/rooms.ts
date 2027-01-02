// the chat rooms one user can open, a page at a time, for the chat panel's switch chat rooms menu
import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import { type ChatMention, type ChatRoom, type ChatRoomsResponse, toChatMentionCount } from "@carlnotes/contracts/chat"
import { db } from "@carlnotes/db"
import { toTeamHoldsTopicFilter } from "@carlnotes/db/contentFilters"
import { chatRoomMentions, chatRoomMessages } from "@carlnotes/db/schema/chat"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { loadChatMentionCounts, toUnseenChatMentionFilter } from "@carlnotes/db/updateCounts"
import { and, desc, eq, inArray, notExists, notInArray, or, sql } from "drizzle-orm"
import { unionAll } from "drizzle-orm/pg-core"
import { z } from "zod"
import {
	parseJsonCursor,
	timedRowCursor,
	toCursorTimestamp,
	toJsonCursor,
	toTimedRowCursorFilter,
	toTimedRowPage,
} from "../cursors"
import { loadTeamChatMentions, loadTeamTopicChatMentions, loadTopicChatMentions } from "./mentions"
import { loadChatRoomMemberPreviews } from "./roomMemberPreviews"

// Keep the next page within the chat menu's room limit.
export const CHAT_ROOMS_PAGE_SIZE = 50

// Keep the time cursor for older clients and resume it once the mention pages end.
export const chatRoomsCursor = z.union([
	timedRowCursor,
	z.object({ mentionBefore: z.number().int().positive(), topics: timedRowCursor.nullable() }),
])
type LoadChatRoomsOptions = {
	cursor?: z.infer<typeof chatRoomsCursor> | null
	openTopicIds?: string[]
	openTeamIds?: string[]
}

/**
 * List every open or mentioned Team and up to 50 extra Topic rooms, preferring open Topics.
 * Continue through the remaining mentions before resuming the time cursor.
 */
export async function loadChatRooms(
	userId: string,
	{ cursor = null, openTopicIds = [], openTeamIds = [] }: LoadChatRoomsOptions = {},
): Promise<ChatRoomsResponse> {
	// Keep membership inside the query even for a user on hundreds of teams.
	const activeTeamIds = toActiveTeamIds(userId)
	const { topicRows, topicChatMentions, nextCursor, topicMentionCount } = await loadRoomPage(
		userId,
		activeTeamIds,
		cursor,
		cursor ? [] : openTopicIds,
	)
	// Include every mentioned Team on the first page and reuse its previews.
	const firstTeamMentions = !cursor && nextCursor ? await loadTeamChatMentions(userId, activeTeamIds) : undefined
	const listedTeamIds = new Set(topicRows.map((room) => room.teamId))

	// Include the team that supplies each topic's members plus any open or mentioned teams.
	const teamIds = [...new Set([...listedTeamIds, ...(firstTeamMentions?.keys() ?? []), ...(cursor ? [] : openTeamIds)])]
	if (!teamIds.length) {
		return { rooms: [], nextCursor }
	}

	// Recheck active membership before returning the details or member previews.
	const teamRows = await db
		.select({ teamId: teams.id, name: teams.name, avatarKey: teams.avatarKey, createdAt: teams.createdAt })
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true), inArray(teams.id, teamIds)))
	if (teamRows.length === 0) {
		return { rooms: [], nextCursor }
	}

	// Attach each member list once, even if several rooms need it.
	const teamById = new Map(teamRows.map((teamRow) => [teamRow.teamId, teamRow]))
	const selectedTeamIds = [...teamById.keys()]
	const [chatRoomMemberPreviewByTeamId, teamChatMentions] = await Promise.all([
		loadChatRoomMemberPreviews(selectedTeamIds),
		firstTeamMentions ?? loadTeamChatMentions(userId, selectedTeamIds),
	])

	// a team's own chat room, then the chat rooms of what it holds, all sorted newest first together
	const datedChatRooms = [
		...teamRows.map((teamRow) => ({
			createdAt: teamRow.createdAt,
			chatRoom: {
				teamId: teamRow.teamId,
				topicId: null,
				name: teamRow.name,
				teamName: teamRow.name,
				teamAvatarVersion: toAvatarKeyVersion(teamRow.avatarKey),
				chatMentions: teamChatMentions.get(teamRow.teamId) ?? [],
				...(chatRoomMemberPreviewByTeamId.get(teamRow.teamId) ?? { chatRoomMembers: [] }),
			},
		})),
		...topicRows
			.filter((row) => row.topicId !== null && teamById.has(row.teamId))
			.map((topicRow) => ({
				createdAt: topicRow.createdAt,
				chatRoom: toTopicChatRoom(topicRow, teamById, topicChatMentions),
			})),
	]
	datedChatRooms.sort((first, second) => second.createdAt.getTime() - first.createdAt.getTime())
	// Count only mentions in Teams the reader can still open.
	const teamMentionCount = cursor
		? undefined
		: selectedTeamIds.reduce((total, teamId) => total + toChatMentionCount(teamChatMentions.get(teamId) ?? []), 0)
	return { rooms: datedChatRooms.map(({ chatRoom }) => chatRoom), nextCursor, topicMentionCount, teamMentionCount }
}

// Select active Team IDs in a subquery.
function toActiveTeamIds(userId: string) {
	return db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
}
type ActiveTeamIds = ReturnType<typeof toActiveTeamIds>

// Read one combined page of team rooms and topic rooms, or continue the mention list.
async function loadRoomPage(
	userId: string,
	teamIds: ActiveTeamIds,
	cursor: z.infer<typeof chatRoomsCursor> | null,
	openTopicIds: string[],
) {
	if (cursor && "at" in cursor) {
		const { pageRows, nextCursor } = await loadTopicChatRoomsPage(userId, teamIds, cursor)
		return {
			topicRows: pageRows,
			topicChatMentions: new Map<string, ChatMention[]>(),
			nextCursor,
			topicMentionCount: undefined,
		}
	}
	return loadMentionedTopicPage(userId, teamIds, cursor, openTopicIds)
}

// Restrict mentioned rooms to the ones below the chronological page, even for a shared topic.
function olderRoomFilter(teamIds: ActiveTeamIds, boundary: z.infer<typeof timedRowCursor>) {
	const rooms = toTopicChatRoomsQuery(teamIds)
	// Exclude the short recent page before checking whether each Team still holds its Topic.
	const recentRooms = db
		.select({ id: rooms.id })
		.from(rooms)
		.where(sql`(${rooms.createdAt},${rooms.id}) >= (${boundary.at}::timestamptz,${boundary.id})`)
	return and(
		notInArray(sql`${chatRoomMessages.topicId} || ':' || ${chatRoomMessages.teamId}`, recentRooms),
		toTeamHoldsTopicFilter(chatRoomMessages.teamId, chatRoomMessages.topicId),
	)
}

// Resume at a mentioned room displaced by an open topic, even when date and message order differ.
function nextMentionBoundary(
	mentions: Map<string, ChatMention[]>,
	rows: TopicChatRoomRow[],
	nextMentionId: number | null,
) {
	if (rows.length < CHAT_ROOMS_PAGE_SIZE) {
		return nextMentionId
	}

	// Retain the first skipped id in the next page's strict range.
	const returnedRoomIds = new Set(rows.map((row) => row.id))
	for (const [topicId, previews] of mentions) {
		// Keep each team on a shared topic independent.
		for (const preview of previews) {
			if (!returnedRoomIds.has(`${topicId}:${preview.teamId}`)) {
				nextMentionId = Math.max(nextMentionId ?? 0, preview.chatMessageId + 1)
			}
		}
	}
	return nextMentionId
}

// Read previews for this window and any open rooms outside it.
async function loadMentionedTopicPage(
	userId: string,
	teamIds: ActiveTeamIds,
	cursor: Exclude<z.infer<typeof chatRoomsCursor>, z.infer<typeof timedRowCursor>> | null,
	openTopicIds: string[],
) {
	// An entire list that fits one page needs no extra lookup.
	const page = cursor
		? { pageRows: [], nextCursor: cursor.topics ? toJsonCursor(cursor.topics) : null }
		: await loadTopicChatRoomsPage(userId, teamIds, null)
	const boundary = page.nextCursor ? parseJsonCursor(timedRowCursor, page.nextCursor) : null
	const mentioned = boundary
		? await loadTeamTopicChatMentions(
				userId,
				teamIds,
				CHAT_ROOMS_PAGE_SIZE,
				cursor?.mentionBefore,
				olderRoomFilter(teamIds, boundary),
			)
		: null

	// Prefer open rooms in the extra page. Avoid reloading the main page's room ids.
	const extraRooms =
		mentioned && (mentioned.mentionsByTopicId.size || openTopicIds.length)
			? await loadChatRoomsOfTopics(
					teamIds,
					openTopicIds,
					mentioned.mentionsByTopicId,
					page.pageRows.map((room) => room.id),
				)
			: []
	const mentionBefore = mentioned
		? nextMentionBoundary(mentioned.mentionsByTopicId, extraRooms, mentioned.nextMentionId)
		: null
	const nextCursor = mentionBefore ? toJsonCursor({ mentionBefore, topics: boundary }) : page.nextCursor

	// Use a full count for badges when previews continue past this page.
	const topicRows = [...page.pageRows, ...extraRooms]
	const topicChatMentions = await loadListedRoomMentions(userId, topicRows, mentioned?.mentionsByTopicId ?? new Map())
	const topicMentionCount =
		!cursor && mentioned ? mentioned.topicMentionCount + countPageMentions(page.pageRows, topicChatMentions) : undefined
	return { topicRows, topicChatMentions, nextCursor, topicMentionCount }
}

// Combine the exact count below the time boundary with the counts on the first page.
function countPageMentions(pageRows: TopicChatRoomRow[], mentions: Map<string, ChatMention[]>) {
	return pageRows.reduce((total, row) => total + toChatMentionCount(roomMentions(row, mentions)), 0)
}

// Match both parts of the room key so shared topics contribute once per team.
function roomMentions(room: TopicChatRoomRow, mentions: Map<string, ChatMention[]>) {
	return room.topicId === null
		? []
		: (mentions.get(room.topicId) ?? []).filter((mention) => mention.teamId === room.teamId)
}

// Reuse the selected previews and read only the listed pairs that still need them.
async function loadListedRoomMentions(
	userId: string,
	listedRooms: TopicChatRoomRow[],
	mentions: Map<string, ChatMention[]>,
) {
	const roomsMissingMentions = listedRooms.filter(
		(room) => room.topicId !== null && !mentions.get(room.topicId)?.some((mention) => mention.teamId === room.teamId),
	)
	const mentionsByTopicId = await loadTopicChatMentions(
		userId,
		roomsMissingMentions.flatMap((row) => (row.topicId ? [row.topicId] : [])),
		roomsMissingMentions.map((row) => row.id),
	)
	for (const [topicId, previews] of mentionsByTopicId) {
		mentions.set(topicId, [...(mentions.get(topicId) ?? []), ...previews])
	}
	return mentions
}

// one topic's chat room in one team, as its select returns it
type TopicChatRoomRow = Awaited<ReturnType<typeof loadChatRoomsOfTopics>>[number]

// the teams' topic chat rooms, owned and shared, one row for each team that holds the topic
function toTopicChatRoomsQuery(teamIds: ActiveTeamIds) {
	const ownedTopicChatRooms = db
		.select({
			id: sql<string>`${topics.id} || ':' || ${topics.teamId}`.as("chat_room_id"),
			topicId: sql<string | null>`${topics.id}`.as("chat_room_topic_id"),
			teamId: sql<string>`${topics.teamId}`.as("chat_room_team_id"),
			name: topics.name,
			createdAt: topics.createdAt,
		})
		.from(topics)
		.where(inArray(topics.teamId, teamIds))
	const sharedTopicChatRooms = db
		.select({
			id: sql<string>`${topics.id} || ':' || ${teamTopics.teamId}`.as("chat_room_id"),
			topicId: sql<string | null>`${topics.id}`.as("chat_room_topic_id"),
			teamId: sql<string>`${teamTopics.teamId}`.as("chat_room_team_id"),
			name: topics.name,
			createdAt: topics.createdAt,
		})
		.from(teamTopics)
		.innerJoin(topics, eq(topics.id, teamTopics.topicId))
		.where(inArray(teamTopics.teamId, teamIds))
	// Page each team's own conversation in the same order, with a distinct cursor key.
	const teamChatRooms = db
		.select({
			id: sql<string>`'team:' || ${teams.id}`.as("chat_room_id"),
			topicId: sql<string | null>`null::text`.as("chat_room_topic_id"),
			teamId: sql<string>`${teams.id}`.as("chat_room_team_id"),
			name: teams.name,
			createdAt: teams.createdAt,
		})
		.from(teams)
		.where(inArray(teams.id, teamIds))
	return unionAll(ownedTopicChatRooms, sharedTopicChatRooms, teamChatRooms).as("topic_chat_rooms")
}

// the columns a topic's chat room reads
function toTopicChatRoomColumns(topicChatRooms: ReturnType<typeof toTopicChatRoomsQuery>) {
	return {
		id: topicChatRooms.id,
		at: toCursorTimestamp(topicChatRooms.createdAt),
		topicId: topicChatRooms.topicId,
		teamId: topicChatRooms.teamId,
		name: topicChatRooms.name,
		createdAt: topicChatRooms.createdAt,
	}
}

// Read one page of team and topic rooms, newest first.
async function loadTopicChatRoomsPage(
	userId: string,
	teamIds: ActiveTeamIds,
	cursor: z.infer<typeof timedRowCursor> | null,
): Promise<{ pageRows: TopicChatRoomRow[]; nextCursor: string | null }> {
	const topicChatRooms = toTopicChatRoomsQuery(teamIds)
	const pageRowsPlusOne = await db
		.select(toTopicChatRoomColumns(topicChatRooms))
		.from(topicChatRooms)
		.where(
			and(
				// Exclude rooms that have their own mention cursor.
				cursor
					? notExists(
							db
								.select({ id: chatRoomMentions.messageId })
								.from(chatRoomMentions)
								.innerJoin(chatRoomMessages, eq(chatRoomMentions.messageId, chatRoomMessages.id))
								.where(
									and(
										toUnseenChatMentionFilter(userId),
										eq(chatRoomMessages.teamId, topicChatRooms.teamId),
										eq(chatRoomMessages.topicId, topicChatRooms.topicId),
									),
								),
						)
					: undefined,
				// Continue in descending time order.
				toTimedRowCursorFilter({
					timedRowCursor: cursor,
					timeColumn: topicChatRooms.createdAt,
					idColumn: topicChatRooms.id,
					direction: "before",
				}),
			),
		)
		// one row past the page tells whether another page follows
		.orderBy(desc(topicChatRooms.createdAt), desc(topicChatRooms.id))
		.limit(CHAT_ROOMS_PAGE_SIZE + 1)
	return toTimedRowPage({ pageRowsPlusOne, pageSize: CHAT_ROOMS_PAGE_SIZE })
}

// the teams' chat rooms on these topics. a topic outside the teams has none
async function loadChatRoomsOfTopics(
	teamIds: ActiveTeamIds,
	openTopicIds: string[],
	mentionsByTopicId: Map<string, ChatMention[]>,
	pageRoomIds: string[],
) {
	const topicChatRooms = toTopicChatRoomsQuery(teamIds)
	return db
		.select(toTopicChatRoomColumns(topicChatRooms))
		.from(topicChatRooms)
		.where(
			and(
				notInArray(topicChatRooms.id, pageRoomIds),
				or(
					inArray(topicChatRooms.topicId, openTopicIds),
					...[...mentionsByTopicId].map(([topicId, mentions]) =>
						and(
							eq(topicChatRooms.topicId, topicId),
							inArray(topicChatRooms.teamId, [...new Set(mentions.map((mention) => mention.teamId))]),
						),
					),
				),
			),
		)
		.orderBy(
			...(openTopicIds.length ? [desc(inArray(topicChatRooms.topicId, openTopicIds))] : []),
			desc(topicChatRooms.createdAt),
			desc(topicChatRooms.id),
		)
		.limit(CHAT_ROOMS_PAGE_SIZE)
}

// one topic's chat room as the menu lists it
function toTopicChatRoom(
	topicRow: TopicChatRoomRow,
	teamById: Map<string, { name: string; avatarKey: string | null }>,
	topicChatMentions: Map<string, ChatMention[]>,
): ChatRoom {
	const team = teamById.get(topicRow.teamId)
	return {
		teamId: topicRow.teamId,
		topicId: topicRow.topicId,
		name: topicRow.name,
		teamName: team?.name ?? "",
		teamAvatarVersion: toAvatarKeyVersion(team?.avatarKey ?? null),
		// each chat room counts only what was said in it, so a topic two teams hold never counts twice in a total
		chatMentions: roomMentions(topicRow, topicChatMentions),
		// the team's own chat room lists the members once for every chat room of the team
		chatRoomMembers: [],
	}
}

/**
 * How many unseen chat mentions the user has across every chat room, as one indexed count.
 */
export async function countUnseenChatMentions(userId: string): Promise<number> {
	// Apply the same active membership and Topic access checks as the push badge.
	const counts = await loadChatMentionCounts([userId])
	return counts.get(userId) ?? 0
}
