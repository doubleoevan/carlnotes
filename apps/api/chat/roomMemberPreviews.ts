import type { ChatRoom } from "@carlnotes/contracts/chat"
import { db } from "@carlnotes/db"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, inArray, lte, sql } from "drizzle-orm"
import { withAvatarVersion } from "../avatars"

export const CHAT_ROOM_MEMBER_PREVIEW_SIZE = 50

// the members a team's chat room names, and how many more the team has
type ChatRoomMemberPreview = Required<Pick<ChatRoom, "chatRoomMembers" | "additionalMemberCount">>

// every team's first active members by username in one query, for each team's own chat room
export async function loadChatRoomMemberPreviews(teamIds: string[]): Promise<Map<string, ChatRoomMemberPreview>> {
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
