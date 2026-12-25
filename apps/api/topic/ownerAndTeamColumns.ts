// the owner's and the owning team's columns that a topic's table row selects, and the join that reads them

import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, type SQL, sql } from "drizzle-orm"

// the owner's and the owning team's columns, with the user's id if they are an active member of the team
export const OWNER_AND_TEAM_COLUMNS = {
	owner: {
		userId: users.id,
		username: users.username,
		avatarSource: users.avatarSource,
		avatarKey: users.avatarKey,
	},
	team: {
		teamId: teams.id,
		name: teams.name,
		avatarKey: teams.avatarKey,
		isPublic: teams.isPublic,
		memberUserId: teamMembers.userId,
	},
}

/**
 * Returns the join condition that matches the user's team_members row in the owning team only while the user is an
 * active member. It matches none for a visitor.
 */
export function toActiveMembershipJoinCondition(userId: string | null): SQL | undefined {
	const isUserMembership = userId === null ? sql`false` : eq(teamMembers.userId, userId)
	return and(eq(teamMembers.teamId, teams.id), isUserMembership, eq(teamMembers.isActive, true))
}
