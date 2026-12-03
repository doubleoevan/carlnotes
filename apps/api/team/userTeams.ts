import { toUsernameWithDigits } from "@carlnotes/contracts/usernames"
import { db, isUniqueViolation } from "@carlnotes/db"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { and, eq, sql } from "drizzle-orm"

// the team every account gets, named after the person who holds it
export function toUserTeamName(username: string): string {
	return `Team ${username}`
}

/**
 * Create a default user team named after them, with them leading it. A user who already leads one keeps it.
 * Returns the team's id, or null if the name could not be settled.
 */
export async function saveDefaultUserTeam(userId: string, username: string): Promise<string | null> {
	const teamName = toUserTeamName(username)

	// the team this user already leads by that name
	const [existingTeam] = await db
		.select({ teamId: teams.id })
		.from(teams)
		.innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
		.where(
			and(
				sql`lower(${teams.name}) = lower(${teamName})`,
				eq(teamMembers.userId, userId),
				eq(teamMembers.role, "leader"),
			),
		)
	if (existingTeam) {
		return existingTeam.teamId
	}

	// the plain name first, then a digits variant for the rare case where someone else already holds it
	return (await insertUserTeam(userId, teamName)) ?? (await insertUserTeam(userId, toUsernameWithDigits(teamName)))
}

// one attempt to add a team and its leader row, returning null if the name is already taken
async function insertUserTeam(userId: string, teamName: string): Promise<string | null> {
	const teamId = crypto.randomUUID()
	try {
		await db.transaction(async (transaction) => {
			await transaction.insert(teams).values({ id: teamId, name: teamName })
			await transaction.insert(teamMembers).values({ teamId, userId, role: "leader" })
		})
	} catch (error) {
		// the case-insensitive unique index reports a name someone else already holds
		if (isUniqueViolation(error)) {
			return null
		}
		throw error
	}
	return teamId
}
