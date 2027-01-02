// the Team that the Skills of a language join. the language is stored on the Team, so the Team's name can change
import type { SkillTeamLanguage } from "@carlnotes/contracts/enums"
import { skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { db, isUniqueViolation } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { readSkillPackage } from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import { readSkillTeamLanguage } from "@carlnotes/pipeline/packageSkills/skillTeamLanguage"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray, isNull, notExists } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"

/**
 * Returns the Team that holds the Skills of a language if the user leads it, because only a leader can add a Topic.
 */
export async function readSkillTeamOfLeader(
	userId: string,
	skillLanguage: SkillTeamLanguage,
): Promise<{ teamId: string; name: string } | null> {
	const [skillTeam] = await db
		.select({ teamId: teams.id, name: teams.name })
		.from(teams)
		.innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
		.where(
			and(
				eq(teams.skillLanguage, skillLanguage),
				eq(teamMembers.userId, userId),
				eq(teamMembers.role, "leader"),
				eq(teamMembers.isActive, true),
			),
		)
	return skillTeam ?? null
}

/**
 * Stores a Skill's language on the Team that owns the Skill, if the user is an admin, the Team has no language yet and
 * no other Team has this language. Of several Topics, the oldest Skill decides. An error is only reported, because the
 * Topics are already saved.
 */
export async function saveSkillTeamLanguage(userId: string, ...topicIds: string[]): Promise<void> {
	if (topicIds.length === 0) {
		return
	}
	try {
		// the oldest Skill whose Team has no language yet
		const [skillTopicRow] = await db
			.select({ packageSkill: topics.packageSkill, teamId: teams.id })
			.from(topics)
			.innerJoin(teams, eq(teams.id, topics.teamId))
			.where(and(inArray(topics.id, topicIds), eq(topics.topicKind, "skill"), isNull(teams.skillLanguage)))
			.orderBy(topics.createdAt)
			.limit(1)

		// only an admin gives a Team its language
		if (!skillTopicRow?.packageSkill || !(await isAllowed(userId, "admin:console"))) {
			return
		}

		// read the language of the package's newest version
		const packageKey = skillPackageKey(skillTopicRow.packageSkill)
		const packageVersion = (await readSkillPackage(packageKey))["dist-tags"].latest ?? "latest"
		const skillLanguage = await readSkillTeamLanguage({ packageKey, packageVersion })

		// of two saves at once the database accepts one, because a language belongs to one Team
		const languageTeams = alias(teams, "language_teams")
		await db
			.update(teams)
			.set({ skillLanguage })
			.where(
				and(
					eq(teams.id, skillTopicRow.teamId),
					isNull(teams.skillLanguage),
					notExists(
						db
							.select({ id: languageTeams.id })
							.from(languageTeams)
							.where(eq(languageTeams.skillLanguage, skillLanguage)),
					),
				),
			)
	} catch (error) {
		if (!isUniqueViolation(error)) {
			reportError(error, "api-route", { topicIds: topicIds.join(" ") })
		}
	}
}
