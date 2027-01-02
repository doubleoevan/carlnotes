// the database helpers for the team api

import type { AdminTeamTopicsPage } from "@carlnotes/contracts/admin"
import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import type { ProfileTeamStatusesPage } from "@carlnotes/contracts/profiles"
import { collectTeamSummaries, type TeamSummariesPage, type TeamSummary } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { and, count, eq, gt, inArray, isNull, or } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { loadTopics } from "../activityTopics"
import { isLeaderRole } from "../authorization"
import { toProfileIdentity } from "../avatars"
import { loadTeamChatMentions } from "../chat/mentions"
import {
	parseJsonCursor,
	timedRowCursor,
	toCursorTimestamp,
	toJsonCursor,
	toTimedRowCursorFilter,
	toTimedRowPage,
} from "../cursors"
import { toRowsInOrder } from "../tableSorts"
import { startOfUtcMonth } from "../topic/quotas"
import { toMemberCountsByTeamQuery, toSpendByTeamQuery, toTopicCountsByTeamQuery } from "../userAndTeamTotals"
import { loadDefaultTeam } from "./defaultTeam"
import { loadTeamTopicIdsPage } from "./teamPage"

// the users table under a second name, so an invitation can join its sender beside its invitee
export const senders = alias(users, "senders")

// the users table under a third name, so a membership can join whoever invited the user
const inviters = alias(users, "inviters")

export const TEAM_PAGE_SIZE = 50
type TeamBoundary = { at: string; id: string }

/**
 * Returns the user's teams, each with the profile user's status there, an active member, invited, or neither.
 */
export async function loadProfileTeamStatuses(
	userId: string,
	profileUserId: string,
	cursor: TeamBoundary | null = null,
): Promise<ProfileTeamStatusesPage> {
	// Keep timestamp precision through ties across pages.
	const afterTeamFilter = toTimedRowCursorFilter({
		timedRowCursor: cursor,
		timeColumn: teams.createdAt,
		idColumn: teams.id,
		direction: "after",
	})
	const pageRowsPlusOne = await db
		.select({
			id: teams.id,
			at: toCursorTimestamp(teams.createdAt),
			name: teams.name,
			avatarKey: teams.avatarKey,
			role: teamMembers.role,
		})
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true), afterTeamFilter))
		.orderBy(teams.createdAt, teams.id)
		.limit(TEAM_PAGE_SIZE + 1)

	// Exclude the extra row before reading members and invites.
	const { pageRows, nextCursor } = toTimedRowPage({ pageRowsPlusOne, pageSize: TEAM_PAGE_SIZE })
	const teamIds = pageRows.map((row) => row.id)
	if (!teamIds.length) {
		return { teams: [], nextCursor }
	}

	// the profile user's active memberships among those teams, and the pending invites to the profile user
	const [memberRows, inviteRows] = await Promise.all([
		db
			.select({ teamId: teamMembers.teamId })
			.from(teamMembers)
			.where(
				and(
					inArray(teamMembers.teamId, teamIds),
					eq(teamMembers.userId, profileUserId),
					eq(teamMembers.isActive, true),
				),
			),
		db
			.select({ teamId: invites.teamId, inviteId: invites.id, invitedByUserId: invites.invitedByUserId })
			.from(invites)
			.where(
				and(
					inArray(invites.teamId, teamIds),
					eq(invites.invitedUserId, profileUserId),
					eq(invites.usedCount, 0),
					isNull(invites.declinedAt),
					or(isNull(invites.expiresAt), gt(invites.expiresAt, new Date())),
				),
			),
	])

	// each team row names its status: a member row wins over an invited one, and neither type reads as none
	const membersByTeamId = new Set(memberRows.map((memberRow) => memberRow.teamId))
	const invitesByTeamId = new Map(inviteRows.map((inviteRow) => [inviteRow.teamId, inviteRow]))
	const statuses = pageRows.map((teamRow) => {
		const invite = invitesByTeamId.get(teamRow.id)
		return {
			teamId: teamRow.id,
			name: teamRow.name,
			avatarVersion: toAvatarKeyVersion(teamRow.avatarKey),
			role: teamRow.role,
			status: membersByTeamId.has(teamRow.id) ? ("member" as const) : invite ? ("invited" as const) : ("none" as const),
			inviteId: invite?.inviteId ?? null,
			canDeleteInvite: Boolean(invite && (isLeaderRole(teamRow.role) || invite.invitedByUserId === userId)),
		}
	})
	return { teams: statuses, nextCursor }
}

/**
 * One zero-based page of a team's topics in the shape the admin page renders them, with where the page sits. An admin
 * sees every topic the team holds and its scan costs.
 */
export async function loadAdminTeamTopics({
	teamId,
	adminUserId,
	page,
}: {
	teamId: string
	adminUserId: string
	page: number
}): Promise<AdminTeamTopicsPage | null> {
	const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId))
	if (!team) {
		return null
	}

	// the same rows a user's own topics table reads, so both subtables show the same columns and totals
	const { topicIds, ...pagePosition } = await loadTeamTopicIdsPage(teamId, page)
	const teamTopics = await loadTopics({ topicIds, signedInUserId: adminUserId })

	// return the topics in the page's order
	return { topics: toRowsInOrder(teamTopics, topicIds, (teamTopic) => teamTopic.id), ...pagePosition }
}

/**
 * This month's spend in cents across each of these teams' topics, keyed by team id. A team holds no key
 * of its own, so what it costs is what its topics cost, split by what produced the spend.
 */
export async function toSpendByTeamId(
	teamIds: string[],
): Promise<Map<string, { scanCents: number; chatCents: number }>> {
	if (teamIds.length === 0) {
		return new Map()
	}

	// one spend entry per team id. zeros where nothing was spent
	const teamSpend = toSpendByTeamQuery(startOfUtcMonth(new Date()))
	const teamSpendRows = await db.select().from(teamSpend).where(inArray(teamSpend.teamId, teamIds))
	const teamSpendRowByTeamId = new Map(teamSpendRows.map((teamSpendRow) => [teamSpendRow.teamId, teamSpendRow]))
	return new Map(
		teamIds.map((teamId) => {
			const teamSpendRow = teamSpendRowByTeamId.get(teamId)
			return [teamId, { scanCents: teamSpendRow?.scanSpendCents ?? 0, chatCents: teamSpendRow?.chatSpendCents ?? 0 }]
		}),
	)
}

/** Collect the released response in pages for consumers without a cursor. */
export async function loadAllTeamSummaries(userId: string): Promise<TeamSummariesPage> {
	return collectTeamSummaries(await loadTeamSummaries(userId), (cursor) => {
		// Decode only a boundary emitted by the preceding query.
		const boundary = parseJsonCursor(timedRowCursor, cursor)
		if (!boundary) {
			throw new Error("Invalid team membership cursor")
		}
		return loadTeamSummaries(userId, boundary)
	})
}

/** Page active memberships before reading costs, leaders or mentions. */
export async function loadTeamSummaries(
	userId: string,
	cursor: TeamBoundary | null = null,
): Promise<TeamSummariesPage> {
	// Preserve microseconds at the page boundary even for teams created from one import.
	const afterTeamFilter = toTimedRowCursorFilter({
		timedRowCursor: cursor,
		timeColumn: teams.createdAt,
		idColumn: teams.id,
		direction: "after",
	})
	const query = db
		.select({
			teamId: teams.id,
			name: teams.name,
			role: teamMembers.role,
			isPublic: teams.isPublic,
			description: teams.description,
			avatarKey: teams.avatarKey,
			at: toCursorTimestamp(teams.createdAt),
			// who invited the user, null if they joined on their own or the inviter's account closed
			inviter: {
				userId: inviters.id,
				username: inviters.username,
				avatarSource: inviters.avatarSource,
				avatarKey: inviters.avatarKey,
			},
		})
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.leftJoin(inviters, eq(inviters.id, teamMembers.invitedByUserId))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true), afterTeamFilter))
		.orderBy(teams.createdAt, teams.id)

	// Exclude the extra row from every downstream query.
	const membershipRows = await query.limit(TEAM_PAGE_SIZE + 1)
	const teamRows = membershipRows.slice(0, TEAM_PAGE_SIZE)
	const lastTeam = teamRows.at(-1)
	const nextCursor =
		membershipRows.length > teamRows.length && lastTeam?.at
			? toJsonCursor({ id: lastTeam.teamId, at: lastTeam.at })
			: null

	// each team's counts, shared with the received invitations that render beside these rows
	const teamIds = teamRows.map((teamRow) => teamRow.teamId)
	const countsByTeamId = await toCountsByTeamId(teamIds)

	// how many active leaders each team has
	const teamLeaderRows = await db
		.select({ teamId: teamMembers.teamId, leaderCount: count() })
		.from(teamMembers)
		.where(and(inArray(teamMembers.teamId, teamIds), eq(teamMembers.isActive, true), eq(teamMembers.role, "leader")))
		.groupBy(teamMembers.teamId)
	const leaderCountByTeamId = new Map(
		teamLeaderRows.map((teamLeaderRow) => [teamLeaderRow.teamId, teamLeaderRow.leaderCount]),
	)

	// what each team's topics cost this month, the user's unseen team chat room mentions, and their default team
	const [spendByTeamId, mentionsByTeamId, defaultTeam] = await Promise.all([
		toSpendByTeamId(teamIds),
		loadTeamChatMentions(userId, teamIds),
		loadDefaultTeam(userId),
	])
	const summaries = teamRows.map(({ at: _at, avatarKey, inviter, ...row }) => ({
		...row,
		invitedBy: toProfileIdentity(inviter),
		isOnlyLeader: isLeaderRole(row.role) && (leaderCountByTeamId.get(row.teamId) ?? 0) <= 1,
		isDefaultTeam: row.teamId === defaultTeam?.teamId,
		memberCount: countsByTeamId.get(row.teamId)?.memberCount ?? 1,
		topicCount: countsByTeamId.get(row.teamId)?.topicCount ?? 0,
		avatarVersion: toAvatarKeyVersion(avatarKey),
		scanSpendCents: spendByTeamId.get(row.teamId)?.scanCents ?? 0,
		chatSpendCents: spendByTeamId.get(row.teamId)?.chatCents ?? 0,
		chatMentions: mentionsByTeamId.get(row.teamId) ?? [],
	}))
	return { teams: summaries, nextCursor }
}

type ToolTeam = Pick<
	TeamSummary,
	"teamId" | "name" | "description" | "isPublic" | "role" | "memberCount" | "topicCount"
>

/** Read just the teams and counts list_teams displays. */
export async function loadToolTeams(
	userId: string,
	offset: number,
	pageSize: number,
): Promise<{ teams: ToolTeam[]; hasMore: boolean }> {
	// Use the tool's offset for this bounded window.
	const rows = await db
		.select({
			teamId: teams.id,
			name: teams.name,
			description: teams.description,
			isPublic: teams.isPublic,
			role: teamMembers.role,
		})
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
		.orderBy(teams.createdAt, teams.id)
		.offset(offset)
		.limit(pageSize + 1)

	// Count only the page and leave the extra team for the next call.
	const page = rows.slice(0, pageSize)
	const counts = await toCountsByTeamId(page.map((row) => row.teamId))
	return {
		teams: page.map((row) => ({ ...row, ...(counts.get(row.teamId) ?? { memberCount: 1, topicCount: 0 }) })),
		hasMore: rows.length > pageSize,
	}
}

/**
 * Returns each team's active-member and topic counts.
 */
export async function toCountsByTeamId(
	teamIds: string[],
): Promise<Map<string, { memberCount: number; topicCount: number }>> {
	if (teamIds.length === 0) {
		return new Map()
	}

	// the active members, and the topics each team owns or shares in, each topic once
	const memberCounts = toMemberCountsByTeamQuery()
	const topicCounts = toTopicCountsByTeamQuery()
	const [memberRows, topicRows] = await Promise.all([
		db.select().from(memberCounts).where(inArray(memberCounts.teamId, teamIds)),
		db.select().from(topicCounts).where(inArray(topicCounts.teamId, teamIds)),
	])

	// one entry per team id
	const memberCountByTeamId = new Map(memberRows.map((memberRow) => [memberRow.teamId, memberRow.memberCount]))
	const topicCountByTeamId = new Map(topicRows.map((topicRow) => [topicRow.teamId, topicRow.topicCount]))
	return new Map(
		teamIds.map((teamId) => [
			teamId,
			{ memberCount: memberCountByTeamId.get(teamId) ?? 0, topicCount: topicCountByTeamId.get(teamId) ?? 0 },
		]),
	)
}
