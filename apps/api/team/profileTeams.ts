import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import { collectTeamSummaries, type TeamSummariesPage } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { and, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { parseJsonCursor, timedRowCursor, toJsonCursor } from "../cursors"
import { loadTeamSummaries, TEAM_PAGE_SIZE, toCountsByTeamId } from "./helpers"

const publicTeamCursor = z.object({ id: z.string(), name: z.string() })

function profileMembership(userId: string, isOwner: boolean) {
	return and(
		eq(teamMembers.userId, userId),
		eq(teamMembers.isActive, true),
		isOwner ? undefined : eq(teamMembers.isMemberVisible, true),
		isOwner ? undefined : eq(teams.isPublic, true),
	)
}

/** Count only the Team rows the profile tool can show. */
export async function countProfileTeams(userId: string, isOwner: boolean) {
	const [total] = await db
		.select({ value: sql<number>`count(*)::int` })
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(profileMembership(userId, isOwner))
	return total?.value ?? 0
}

/** Choose the permitted list before interpreting a caller's cursor. */
export function loadProfileTeamsPage(profileId: string, isOwner: boolean, cursor?: string) {
	if (isOwner) {
		const boundary = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
		return cursor && !boundary ? null : loadTeamSummaries(profileId, boundary)
	}
	// Public lists sort by name and expose no private membership fields.
	const boundary = cursor ? parseJsonCursor(publicTeamCursor, cursor) : null
	return cursor && !boundary ? null : loadPublicTeams(profileId, boundary)
}

/** Keep older profile clients and old visitor cache entries complete. */
export function completePublicTeams<Page extends { teams: TeamSummariesPage["teams"]; nextCursor?: string | null }>(
	profileId: string,
	firstProfilePage: Page,
) {
	return collectTeamSummaries(firstProfilePage, async (cursor) => {
		// Recheck public visibility on every page.
		const nextProfilePage = await loadProfileTeamsPage(profileId, false, cursor)
		if (!nextProfilePage) {
			throw new Error("Invalid public team cursor")
		}
		return nextProfilePage
	})
}

/**
 * The teams a user belongs to as another user sees them: the public ones they are a member of.
 * Who invited them and their unopened chat mentions belong to the user's teams page.
 */
export async function loadPublicTeams(
	userId: string,
	cursor: z.infer<typeof publicTeamCursor> | null = null,
): Promise<TeamSummariesPage> {
	// a membership to a team that isn't public does not show up on the profile for a visitor
	const publicTeamRows = await db
		.select({
			teamId: teams.id,
			name: teams.name,
			description: teams.description,
			isPublic: teams.isPublic,
			avatarKey: teams.avatarKey,
			role: teamMembers.role,
		})
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(
			and(
				profileMembership(userId, false),
				cursor ? sql`(${teams.name},${teams.id}) > (${cursor.name},${cursor.id})` : undefined,
			),
		)
		.orderBy(teams.name, teams.id)
		.limit(TEAM_PAGE_SIZE + 1)

	// Apply the same name and ID ordering when a page ends on a tie.
	const teamRows = publicTeamRows.slice(0, TEAM_PAGE_SIZE)
	const lastTeam = teamRows.at(-1)
	const nextCursor =
		lastTeam && publicTeamRows.length > TEAM_PAGE_SIZE
			? toJsonCursor({ name: lastTeam.name, id: lastTeam.teamId })
			: null

	// the counts the team row's subtables open, loaded for every listed team at once
	const countsByTeamId = await toCountsByTeamId(teamRows.map((teamRow) => teamRow.teamId))
	const summaries = teamRows.map((teamRow) => ({
		teamId: teamRow.teamId,
		name: teamRow.name,
		description: teamRow.description,
		isPublic: teamRow.isPublic,
		avatarVersion: toAvatarKeyVersion(teamRow.avatarKey),
		memberCount: countsByTeamId.get(teamRow.teamId)?.memberCount ?? 0,
		topicCount: countsByTeamId.get(teamRow.teamId)?.topicCount ?? 0,
		// a team's spend is its members' business, so a profile visitor is told none of it
		scanSpendCents: 0,
		chatSpendCents: 0,
		role: teamRow.role,
		isOnlyLeader: false,
		invitedBy: null,
		chatMentions: [],
	}))
	return { teams: summaries, nextCursor }
}
