import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { clearPages } from "@carlnotes/db/clearPages"
import {
	assertPersonalSourcesConverted,
	lockPersonalSourcesTopic,
	lockTopicWithSameOwner,
} from "@carlnotes/db/personalSourcesLocks"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { clearUnseenCommentMentions, loadTopicMentionedUserIds } from "@carlnotes/db/unseenCommentMentions"
import { clearVisitorPagesOfTopic, clearVisitorTeamPages } from "@carlnotes/db/visitorPageCaches"
import {
	rebuildDashboardsByTopicId,
	rebuildPlatformDashboard,
	rebuildTopicDashboardsById,
} from "@carlnotes/pipeline/dashboardRebuild"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm"
import { isLeaderRole } from "../authorization"
import { deleteTopicListenerTokens } from "../podcast/podcastFeedTokens"
import { toTopicAccessFilter } from "../topic/permissions"
import { saveSkillTeamLanguage } from "../topic/skillTeam"
import { updateTopicSubscriberCount } from "../topic/subscriberCounts"
import { saveTeamTopicSubscriptions, toTeamRole } from "./members"

export { createTeam } from "./createTeam"

// A save may accept only a prefix. Remember the original teams even for Topics that were detached.
type TeamDashboardChanges = {
	topicIds: string[]
	previousTopics: { ownerId: string; teamId: string }[]
	platformChanged: boolean
}

export async function withTeamDashboardChanges<T>(save: (changes: TeamDashboardChanges) => Promise<T>): Promise<T> {
	const changes: TeamDashboardChanges = { topicIds: [], previousTopics: [], platformChanged: false }
	try {
		return await save(changes)
	} finally {
		if (changes.topicIds.length) {
			await rebuildDashboardsByTopicId({ ...changes, shouldDeleteSnapshots: true }).catch((error) =>
				reportError(error, "api-route"),
			)
		}
	}
}

/**
 * Attach a topic to the acting leader's team. A topic this team already holds is rejected instead of re-added.
 */
export async function addTopicToTeam(
	userId: string,
	teamId: string,
	topicId: string,
	transaction?: DbTransaction,
	changes?: TeamDashboardChanges,
): Promise<"added" | "forbidden" | "alreadyAdded"> {
	// attaching is a leader's power
	if (!isLeaderRole(await toTeamRole(userId, teamId, transaction))) {
		return "forbidden"
	}

	// a new Topic attaches in its creation transaction before its URL can have a cached page
	if (transaction) {
		return addTopicInTransaction(transaction, userId, teamId, topicId)
	}
	// attach, then drop the visitors' copies of the topic's page, which names its teams
	const addTopicResult = await db.transaction((transaction) =>
		addTopicInTransaction(transaction, userId, teamId, topicId),
	)
	if (addTopicResult === "added") {
		// store the Skill's language on the Team, if the Topic is a Skill
		void saveSkillTeamLanguage(userId, topicId)
		if (changes) {
			// rebuild the Topic's and the platform's Dashboards after the save, and clear the visitor pages now
			changes.topicIds.push(topicId)
			changes.platformChanged = true
			await clearVisitorPagesOfTopic(topicId).catch((error) => reportError(error, "api-route", { teamId }))
		} else {
			// clear the Topic's visitor pages and rebuild its Dashboards now
			await clearVisitorPagesOfTopic(topicId)
			await rebuildTopicDashboardsById(topicId)
		}
	}
	return addTopicResult
}

// check visibility with the connection that already holds the Topic lock
async function canAttachTopic(
	transaction: DbTransaction,
	userId: string,
	topic: typeof topics.$inferSelect,
): Promise<boolean> {
	// the owner's topic and a public topic attach, and another person's private topic never does
	if (topic.ownerId === userId || topic.visibility === "public") {
		return true
	}
	if (topic.visibility === "private") {
		return false
	}

	// an invite topic attaches if the user can read it
	const [visible] = await transaction
		.select({ id: topics.id })
		.from(topics)
		.where(and(eq(topics.id, topic.id), toTopicAccessFilter(userId)))
	return !!visible
}

// the attach write shared by creation and the attach route
async function addTopicInTransaction(
	transaction: DbTransaction,
	userId: string,
	teamId: string,
	topicId: string,
): Promise<"added" | "forbidden" | "alreadyAdded"> {
	// anyone may hand over a topic they can read, except a private one, which stays its owner's alone
	const topic = await lockPersonalSourcesTopic(transaction, topicId)
	if (!topic || !(await canAttachTopic(transaction, userId, topic))) {
		return "forbidden"
	}
	await assertPersonalSourcesConverted(transaction, topicId)
	// this team having it already, as its owner or through a share, is the one rejection left
	if (topic.teamId === teamId) {
		return "alreadyAdded"
	}
	// the share half of the check
	const [heldShare] = await transaction
		.select({ topicId: teamTopics.topicId })
		.from(teamTopics)
		.where(and(eq(teamTopics.teamId, teamId), eq(teamTopics.topicId, topicId)))
		.limit(1)
	if (heldShare) {
		return "alreadyAdded"
	}

	// only the topic owner's own teams may become the owning team
	const [ownerLeadsTarget] = await transaction
		.select({ userId: teamMembers.userId })
		.from(teamMembers)
		.where(
			and(
				eq(teamMembers.teamId, teamId),
				eq(teamMembers.userId, topic.ownerId),
				eq(teamMembers.role, "leader"),
				eq(teamMembers.isActive, true),
			),
		)
		.limit(1)

	// an unowned topic becomes this team's own when the owner leads here
	if (!topic.teamId && ownerLeadsTarget) {
		const addedRows = await transaction
			.update(topics)
			.set({ teamId })
			.where(and(eq(topics.id, topicId), isNull(topics.teamId)))
			.returning({ id: topics.id })

		// an empty return means another team owned it between the read and here
		if (addedRows.length === 0) {
			return "alreadyAdded"
		}
	} else {
		// the share row for every other case
		const sharedRows = await transaction
			.insert(teamTopics)
			.values({ teamId, topicId })
			.onConflictDoNothing()
			.returning({ topicId: teamTopics.topicId })

		// an empty return means this team already holds it
		if (sharedRows.length === 0) {
			return "alreadyAdded"
		}
	}

	// the delivery: every activated team member's subscription, with email off, written after the topic attached
	const teamMemberRows = await transaction
		.select({ userId: teamMembers.userId })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
	await saveTeamTopicSubscriptions(
		transaction,
		teamId,
		teamMemberRows.map((teamMemberRow) => teamMemberRow.userId),
		[{ id: topicId, frequency: topic.frequency }],
	)
	return "added"
}

/**
 * Takes a topic out of a team in the caller's transaction, and returns the members whose subscription ended with it.
 * The named owner keeps their own subscription.
 */
export async function detachTopicFromTeam(
	transaction: DbTransaction,
	{ topicId, teamId, ownerId }: { topicId: string; teamId: string; ownerId: string | null },
): Promise<string[]> {
	// the team's active members, who lose their subscription unless another of their teams has the topic
	const teamMemberRows = await transaction
		.select({ userId: teamMembers.userId })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))

	// end both ways that the team can have the topic: the owning column and the shared-in row
	const ownedTopicRows = await transaction
		.update(topics)
		.set({ teamId: null })
		.where(and(eq(topics.id, topicId), eq(topics.teamId, teamId)))
		.returning({ id: topics.id })
	await transaction.delete(teamTopics).where(and(eq(teamTopics.teamId, teamId), eq(teamTopics.topicId, topicId)))

	// if this team was the owning team, the oldest other team that has the topic and that the topic's owner leads becomes
	// the owning team
	if (ownedTopicRows.length > 0 && ownerId) {
		const [nextOwningTeam] = await transaction
			.select({ teamId: teamTopics.teamId })
			.from(teamTopics)
			.innerJoin(
				teamMembers,
				and(eq(teamMembers.teamId, teamTopics.teamId), eq(teamMembers.userId, ownerId), eq(teamMembers.role, "leader")),
			)
			.where(eq(teamTopics.topicId, topicId))
			.orderBy(teamTopics.createdAt)
			.limit(1)

		// store the next owning team on the topic, and delete the team's share row
		if (nextOwningTeam) {
			await transaction.update(topics).set({ teamId: nextOwningTeam.teamId }).where(eq(topics.id, topicId))
			await transaction
				.delete(teamTopics)
				.where(and(eq(teamTopics.teamId, nextOwningTeam.teamId), eq(teamTopics.topicId, topicId)))
		}
	}

	// the active members of the other teams that the topic is shared with, who keep their subscription
	const coveredMemberIds = transaction
		.select({ userId: teamMembers.userId })
		.from(teamMembers)
		.innerJoin(teamTopics, eq(teamTopics.teamId, teamMembers.teamId))
		.where(and(eq(teamTopics.topicId, topicId), eq(teamMembers.isActive, true)))

	// the active members of the topic's owning team, who keep their subscription too
	const owningTeamMemberIds = transaction
		.select({ userId: teamMembers.userId })
		.from(teamMembers)
		.innerJoin(topics, eq(topics.teamId, teamMembers.teamId))
		.where(and(eq(topics.id, topicId), eq(teamMembers.isActive, true)))

	// leave out the topic's owner, and stop if no other member is left
	const teamMemberIds = teamMemberRows.map((teamMemberRow) => teamMemberRow.userId).filter((id) => id !== ownerId)
	if (teamMemberIds.length === 0) {
		return []
	}

	// end the subscription of every other member
	const deactivatedSubscriptionRows = await transaction
		.update(subscriptions)
		.set({ isActive: false, isEmailEnabled: false })
		.where(
			and(
				eq(subscriptions.topicId, topicId),
				inArray(subscriptions.subscriberUserId, teamMemberIds),
				notInArray(subscriptions.subscriberUserId, coveredMemberIds),
				notInArray(subscriptions.subscriberUserId, owningTeamMemberIds),
			),
		)
		.returning({ subscriberUserId: subscriptions.subscriberUserId })

	// update the stored count after the deactivations, and return the members who lost a subscription
	await updateTopicSubscriberCount(topicId, transaction)
	return deactivatedSubscriptionRows.map((deactivatedSubscriptionRow) => deactivatedSubscriptionRow.subscriberUserId)
}

/**
 * Detach a topic from the team, ending team access while ownership never moved.
 */
export async function removeTopicFromTeam(
	userId: string,
	teamId: string,
	topicId: string,
	changes?: TeamDashboardChanges,
): Promise<boolean> {
	// detaching is a leader's power, and the topic's owner may always pull their own topic back
	const [topic] = await db
		.select({ ownerId: topics.ownerId, teamId: topics.teamId })
		.from(topics)
		.where(eq(topics.id, topicId))
	if (!isLeaderRole(await toTeamRole(userId, teamId)) && topic?.ownerId !== userId) {
		return false
	}

	// scoped to this team, so a stale id cannot detach through it
	const deactivatedSubscriberUserIds = await db.transaction(async (transaction) => {
		// the topic keeps the owner whose rights were checked. a takeover locks it before the first write too
		if (topic) {
			await lockTopicWithSameOwner(transaction, { id: topicId, ownerId: topic.ownerId })
		}
		return detachTopicFromTeam(transaction, { topicId, teamId, ownerId: topic?.ownerId ?? null })
	})

	// delete the podcast feed token of each member who lost the subscription, drop the visitors' copies of the
	// topic's pages, which name its teams, and of the team's page, which no longer lists it, and clear the cached
	// comment mentions of the topic's mentioned users
	const previousTopic = { ownerId: topic?.ownerId ?? userId, teamId }
	const platformChanged = topic?.teamId === teamId
	if (changes) {
		changes.topicIds.push(topicId)
		changes.previousTopics.push(previousTopic)
		changes.platformChanged ||= platformChanged
	}

	// Standalone writes refresh immediately. The editor refreshes all affected Dashboards together.
	await Promise.all([
		deleteTopicListenerTokens(topicId, deactivatedSubscriberUserIds),
		clearVisitorPagesOfTopic(topicId),
		clearVisitorTeamPages(teamId),
		loadTopicMentionedUserIds(topicId).then(clearUnseenCommentMentions),
		changes
			? undefined
			: rebuildDashboardsByTopicId({
					topicIds: [topicId],
					previousTopics: [previousTopic],
					shouldDeleteSnapshots: true,
					platformChanged,
				}),
	]).catch((error) => {
		if (!changes) {
			throw error
		}
		reportError(error, "api-route", { teamId })
	})
	return true
}

/**
 * Update the team's name, description, or visibility. Leader-only.
 */
export async function updateTeam(
	userId: string,
	teamId: string,
	payload: { name?: string; description?: string | null; isPublic?: boolean },
): Promise<"saved" | "forbidden" | "name-taken"> {
	// updating is a leader's power
	if (!isLeaderRole(await toTeamRole(userId, teamId))) {
		return "forbidden"
	}

	// the name and visibility before the update, then the update. the case-insensitive unique index catches a rename
	// onto a taken name
	const [storedTeam] = await db
		.select({ name: teams.name, isPublic: teams.isPublic })
		.from(teams)
		.where(eq(teams.id, teamId))
	try {
		await db.update(teams).set(payload).where(eq(teams.id, teamId))
	} catch (error) {
		// only the duplicate is named
		if (isUniqueViolation(error)) {
			return "name-taken"
		}
		throw error
	}

	// every edit changes the team page's visitor copy. a rename or a visibility change leaves the origin and edge copies
	// of the team's Team Dashboard stale, and a visibility change leaves the team's page at the edge too, in one purge
	await clearVisitorTeamPages(teamId)
	const isRenamed = payload.name !== undefined && payload.name !== storedTeam?.name
	const isVisibilityChanged = payload.isPublic !== undefined && payload.isPublic !== storedTeam?.isPublic
	if (isVisibilityChanged) {
		await rebuildPlatformDashboard(!payload.isPublic)
	}
	if (isRenamed || isVisibilityChanged) {
		await clearPages({
			teamIds: isVisibilityChanged ? [teamId] : [],
			dashboardSubjects: [{ dashboardKind: "teamDashboard", subjectId: teamId }],
		})
	}
	return "saved"
}

// Apply one edit with the same checks as the individual routes and return the first rejection to the editor.
export async function applyTeamTopicChange(
	userId: string,
	teamId: string,
	topicId: string,
	action: "add" | "remove",
	changes: TeamDashboardChanges,
): Promise<string | null> {
	if (action === "remove") {
		return (await removeTopicFromTeam(userId, teamId, topicId, changes))
			? null
			: "A topic couldn't be removed. Try saving again."
	}
	const result = await addTopicToTeam(userId, teamId, topicId, undefined, changes)
	// A retry after a lost response can find the requested membership already in place.
	return result === "forbidden" ? "That topic isn't yours to add." : null
}
