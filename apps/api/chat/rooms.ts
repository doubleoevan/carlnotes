// the chat rooms one user can open, a page at a time, for the chat panel's switch chat rooms menu
import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import type { ChatMention, ChatRoom, ChatRoomsResponse } from "@carlnotes/contracts/chat"
import { db } from "@carlnotes/db"
import { chatRoomMentions, chatRoomMessages } from "@carlnotes/db/schema/chat"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { toUnseenChatMentionFilter } from "@carlnotes/db/updateCounts"
import { and, count, desc, eq, inArray, lte, sql } from "drizzle-orm"
import { unionAll } from "drizzle-orm/pg-core"
import type { z } from "zod"
import { withAvatarVersion } from "../avatars"
import { type timedRowCursor, toCursorTimestamp, toTimedRowCursorFilter, toTimedRowPage } from "../cursors"
import { loadTeamChatMentions, loadTeamTopicChatMentions, loadTopicChatMentions } from "./mentions"

// how many topic chat rooms a page lists, and how many members a team's chat room names
export const CHAT_ROOMS_PAGE_SIZE = 50
export const CHAT_ROOM_MEMBER_PREVIEW_SIZE = 50

// the page of older topic chat rooms to read, or the topics whose chat rooms the first page lists however old they are
type LoadChatRoomsOptions = { cursor?: z.infer<typeof timedRowCursor> | null; openTopicIds?: string[] }

/**
 * Loads a page of the chat rooms a user may open, newest first. The first page lists their teams' own chat rooms, the
 * newest topic chat rooms, and any older one that holds an unseen mention or that the user has open. A cursor's page
 * lists the topic chat rooms after it.
 */
export async function loadChatRooms(
	userId: string,
	{ cursor = null, openTopicIds = [] }: LoadChatRoomsOptions = {},
): Promise<ChatRoomsResponse> {
	// the teams the user actively belongs to, which is what opens a chat room
	const teamRows = await db
		.select({ teamId: teams.id, name: teams.name, avatarKey: teams.avatarKey, createdAt: teams.createdAt })
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
	if (teamRows.length === 0) {
		return { rooms: [], nextCursor: null }
	}

	// read a page of topic chat rooms. a cursor's page returns with the mentions of its topics alone
	const teamIds = teamRows.map((teamRow) => teamRow.teamId)
	const teamById = new Map(teamRows.map((teamRow) => [teamRow.teamId, teamRow]))
	const { pageRows, nextCursor } = await loadTopicChatRoomsPage(teamIds, cursor)
	if (cursor) {
		const pageTopicIds = pageRows.map((topicRow) => topicRow.topicId)
		const topicChatMentions = await loadTopicChatMentions(userId, pageTopicIds)
		return { rooms: pageRows.map((topicRow) => toTopicChatRoom(topicRow, teamById, topicChatMentions)), nextCursor }
	}

	// every unseen mention in the teams' chat rooms, and the teams' members
	const [teamChatMentions, topicChatMentions, chatRoomMemberPreviewByTeamId] = await Promise.all([
		loadTeamChatMentions(userId, teamIds),
		loadTeamTopicChatMentions(userId, teamIds),
		loadChatRoomMemberPreviews(teamIds),
	])

	// the newest topic chat rooms, and the older ones that hold a mention or that the user has open
	const openOrMentionedTopicIds = [...new Set([...openTopicIds, ...topicChatMentions.keys()])]
	const openOrMentionedTopicRows =
		openOrMentionedTopicIds.length > 0 ? await loadChatRoomsOfTopics(teamIds, openOrMentionedTopicIds) : []
	const topicRows = [
		...new Map([...pageRows, ...openOrMentionedTopicRows].map((topicRow) => [topicRow.id, topicRow])).values(),
	]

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
		...topicRows.map((topicRow) => ({
			createdAt: topicRow.createdAt,
			chatRoom: toTopicChatRoom(topicRow, teamById, topicChatMentions),
		})),
	]
	datedChatRooms.sort((first, second) => second.createdAt.getTime() - first.createdAt.getTime())
	return { rooms: datedChatRooms.map(({ chatRoom }) => chatRoom), nextCursor }
}

// one topic's chat room in one team, as its select returns it
type TopicChatRoomRow = Awaited<ReturnType<typeof loadChatRoomsOfTopics>>[number]

// the teams' topic chat rooms, owned and shared, one row for each team that holds the topic
function toTopicChatRoomsQuery(teamIds: string[]) {
	const ownedTopicChatRooms = db
		.select({
			id: sql<string>`${topics.id} || ':' || ${topics.teamId}`.as("chat_room_id"),
			topicId: sql<string>`${topics.id}`.as("chat_room_topic_id"),
			teamId: sql<string>`${topics.teamId}`.as("chat_room_team_id"),
			name: topics.name,
			createdAt: topics.createdAt,
		})
		.from(topics)
		.where(inArray(topics.teamId, teamIds))
	const sharedTopicChatRooms = db
		.select({
			id: sql<string>`${topics.id} || ':' || ${teamTopics.teamId}`.as("chat_room_id"),
			topicId: sql<string>`${topics.id}`.as("chat_room_topic_id"),
			teamId: sql<string>`${teamTopics.teamId}`.as("chat_room_team_id"),
			name: topics.name,
			createdAt: topics.createdAt,
		})
		.from(teamTopics)
		.innerJoin(topics, eq(topics.id, teamTopics.topicId))
		.where(inArray(teamTopics.teamId, teamIds))
	return unionAll(ownedTopicChatRooms, sharedTopicChatRooms).as("topic_chat_rooms")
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

// one page of the teams' topic chat rooms, newest topic first
async function loadTopicChatRoomsPage(
	teamIds: string[],
	cursor: z.infer<typeof timedRowCursor> | null,
): Promise<{ pageRows: TopicChatRoomRow[]; nextCursor: string | null }> {
	const topicChatRooms = toTopicChatRoomsQuery(teamIds)
	const pageRowsPlusOne = await db
		.select(toTopicChatRoomColumns(topicChatRooms))
		.from(topicChatRooms)
		.where(
			toTimedRowCursorFilter({
				timedRowCursor: cursor,
				timeColumn: topicChatRooms.createdAt,
				idColumn: topicChatRooms.id,
				direction: "before",
			}),
		)
		// one row past the page tells whether another page follows
		.orderBy(desc(topicChatRooms.createdAt), desc(topicChatRooms.id))
		.limit(CHAT_ROOMS_PAGE_SIZE + 1)
	return toTimedRowPage({ pageRowsPlusOne, pageSize: CHAT_ROOMS_PAGE_SIZE })
}

// the teams' chat rooms on these topics. a topic outside the teams has none
async function loadChatRoomsOfTopics(teamIds: string[], topicIds: string[]) {
	const topicChatRooms = toTopicChatRoomsQuery(teamIds)
	return db
		.select(toTopicChatRoomColumns(topicChatRooms))
		.from(topicChatRooms)
		.where(inArray(topicChatRooms.topicId, topicIds))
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
		chatMentions: (topicChatMentions.get(topicRow.topicId) ?? []).filter(
			(chatMention) => chatMention.teamId === topicRow.teamId,
		),
		// the team's own chat room lists the members once for every chat room of the team
		chatRoomMembers: [],
	}
}

// the members a team's chat room names, and how many more the team has
type ChatRoomMemberPreview = Required<Pick<ChatRoom, "chatRoomMembers" | "additionalMemberCount">>

// every team's first active members by username in one query, for each team's own chat room
async function loadChatRoomMemberPreviews(teamIds: string[]): Promise<Map<string, ChatRoomMemberPreview>> {
	// rank and count the active members within each team
	const rankedMembers = db
		.select({
			teamId: teamMembers.teamId,
			userId: users.id,
			username: users.username,
			avatarSource: users.avatarSource,
			avatarKey: users.avatarKey,
			memberRank: sql<number>`row_number() over (partition by ${teamMembers.teamId} order by ${users.username})`.as(
				"member_rank",
			),
			memberCount: sql<number>`count(*) over (partition by ${teamMembers.teamId})`.mapWith(Number).as("member_count"),
		})
		.from(teamMembers)
		.innerJoin(users, eq(users.id, teamMembers.userId))
		.where(and(inArray(teamMembers.teamId, teamIds), eq(teamMembers.isActive, true)))
		.as("ranked_members")

	// read the first members of each team
	const memberRows = await db
		.select()
		.from(rankedMembers)
		.where(lte(rankedMembers.memberRank, CHAT_ROOM_MEMBER_PREVIEW_SIZE))
		.orderBy(rankedMembers.username)

	// each team's named members, in the username order that the query returned
	const chatRoomMemberPreviewByTeamId = new Map<string, ChatRoomMemberPreview>()
	for (const { teamId, memberRank: _memberRank, memberCount, ...memberColumns } of memberRows) {
		const chatRoomMemberPreview = chatRoomMemberPreviewByTeamId.get(teamId) ?? {
			chatRoomMembers: [],
			additionalMemberCount: Math.max(0, memberCount - CHAT_ROOM_MEMBER_PREVIEW_SIZE),
		}
		chatRoomMemberPreview.chatRoomMembers.push(withAvatarVersion(memberColumns))
		chatRoomMemberPreviewByTeamId.set(teamId, chatRoomMemberPreview)
	}
	return chatRoomMemberPreviewByTeamId
}

/**
 * How many unseen chat mentions the user has across every chat room, as one indexed count.
 */
export async function countUnseenChatMentions(userId: string): Promise<number> {
	// the unseen mentions, less the ones by people the user has blocked and in messages the user reported
	const [chatMentionRow] = await db
		.select({ unseen: count() })
		.from(chatRoomMentions)
		.innerJoin(chatRoomMessages, eq(chatRoomMessages.id, chatRoomMentions.messageId))
		.where(toUnseenChatMentionFilter(userId))
	return chatMentionRow?.unseen ?? 0
}
