import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { assertPersonalSourcesConverted, lockTopics } from "@carlnotes/db/personalSourcesLocks"
import { canCreateTeamToday } from "@carlnotes/db/quotas"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { rebuildTopicDashboardsById } from "@carlnotes/pipeline/dashboardRebuild"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray, or } from "drizzle-orm"
import { toTopicAccessFilter } from "../topic/permissions"
import { saveSkillTeamLanguage } from "../topic/skillTeam"
import { saveTeamTopicSubscriptions } from "./teamSubscriptions"

/**
 * Create a team with the user as its leader, attaching eligible owned and shared Topics. Rejected past
 * the daily creation limit. The page lives at the team id, like a profile's.
 */
export async function createTeam(
	userId: string,
	payload: { name: string; topicIds: string[]; description?: string | null; isPublic?: boolean },
): Promise<{ status: "created"; teamId: string } | { status: "quota" } | { status: "name-taken" }> {
	// the team, its leader, and the named topics are written together
	const teamId = crypto.randomUUID()
	try {
		const created = await db.transaction(async (transaction) => {
			// Check this user's quota while holding the creation lock until commit.
			if (!(await canCreateTeamToday(userId, transaction))) {
				return false
			}

			// Lock the Topics before the first write, because a takeover locks them first too.
			await lockTopics(transaction, payload.topicIds)
			await transaction.insert(teams).values({
				id: teamId,
				name: payload.name,
				description: payload.description ?? null,
				isPublic: payload.isPublic ?? false,
			})
			await transaction.insert(teamMembers).values({ teamId, userId, role: "leader" })
			// A new team has one leader, no other members and no existing shares.
			await attachInitialTeamTopics(transaction, userId, teamId, payload.topicIds)
			return true
		})
		if (!created) {
			return { status: "quota" }
		}
	} catch (error) {
		// the case-insensitive unique index catches a create racing for a taken name
		if (isUniqueViolation(error)) {
			return { status: "name-taken" }
		}
		throw error
	}

	// store the Skill's language on the new Team, if one of the Topics is a Skill
	void saveSkillTeamLanguage(userId, ...payload.topicIds)

	// drop the visitors' copies of each attached topic's page, which names its teams, and rebuild the Dashboards of the
	// topics the team now owns
	await Promise.all([
		clearVisitorPagesOfTopic(...payload.topicIds).catch((error) => reportError(error, "api-route", { teamId })),
		rebuildTopicDashboardsById(...payload.topicIds).catch((error) => reportError(error, "api-route", { teamId })),
	])
	return { status: "created", teamId }
}

async function attachInitialTeamTopics(
	transaction: DbTransaction,
	userId: string,
	teamId: string,
	topicIds: string[],
): Promise<void> {
	if (!topicIds.length) {
		return
	}

	// Read the locked Topics, because a takeover can have ended the creator's access. Never share another owner's private
	// topic.
	const attachableTopics = await transaction
		.select()
		.from(topics)
		.where(
			and(
				inArray(topics.id, topicIds),
				or(
					eq(topics.ownerId, userId),
					eq(topics.visibility, "public"),
					and(eq(topics.visibility, "invite"), toTopicAccessFilter(userId)),
				),
			),
		)
		.orderBy(topics.id)
	if (!attachableTopics.length) {
		return
	}

	// Check conversion after acquiring the locks so a concurrent conversion cannot race this write.
	await assertPersonalSourcesConverted(
		transaction,
		attachableTopics.map((topic) => topic.id),
	)
	// separate direct team ownership from shared access
	const ownedTopicIds: string[] = []
	const sharedTeamTopics: { teamId: string; topicId: string }[] = []
	for (const topic of attachableTopics) {
		// assign only the creator's teamless topics to the new team
		if (!topic.teamId && topic.ownerId === userId) {
			ownedTopicIds.push(topic.id)
		} else {
			sharedTeamTopics.push({ teamId, topicId: topic.id })
		}
	}
	// attach owned topics directly
	if (ownedTopicIds.length) {
		await transaction.update(topics).set({ teamId }).where(inArray(topics.id, ownedTopicIds))
	}
	// share the remaining eligible topics without changing ownership
	if (sharedTeamTopics.length) {
		await transaction.insert(teamTopics).values(sharedTeamTopics)
	}
	await saveTeamTopicSubscriptions(transaction, teamId, [userId], attachableTopics)
}
