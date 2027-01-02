import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { clearPages } from "@carlnotes/db/clearPages"
import { assertPersonalSourcesConverted, lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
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
import { deleteDetachedListenerTokens, deleteTopicListenerTokens } from "../podcast/podcastFeedTokens"
import { toTopicAccessFilter } from "../topic/permissions"
import { saveSkillTeamLanguage } from "../topic/skillTeam"
import { updateTopicSubscriberCount } from "../topic/subscriberCounts"
import { toTeamRole } from "./members"
import { reportTeamSubscription, subscribeActiveMembers } from "./teamSubscriptions"
import { saveTeamTopicBatch, type TeamTopicEdit } from "./teamTopicEdits"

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
): Promise<"added" | "forbidden" | "alreadyAdded"> {
	// A new Topic attaches in its creation transaction.
	if (transaction) {
		return addTopicInTransaction(transaction, userId, teamId, topicId)
	}
	// attach, then drop the visitors' copies of the topic's page, which names its teams
	const addTopicResult = await db.transaction((transaction) =>
		addTopicInTransaction(transaction, userId, teamId, topicId),
	)
	if (addTopicResult === "added") {
		void saveSkillTeamLanguage(userId, topicId)
		await clearVisitorPagesOfTopic(topicId)
		await rebuildTopicDashboardsById(topicId)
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
	// Lock the Topic before its Team, as a transfer or join does.
	const topic = await lockPersonalSourcesTopic(transaction, topicId)
	await transaction.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update")
	if (!isLeaderRole(await toTeamRole(userId, teamId, transaction))) {
		return "forbidden"
	}

	// Check access using the locked Topic.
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

	// Subscribe active members in the same transaction as the attachment.
	await subscribeActiveMembers(transaction, teamId, { id: topicId, frequency: topic.frequency })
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
export async function removeTopicFromTeam(userId: string, teamId: string, topicId: string): Promise<boolean> {
	// Check leadership and Topic ownership under the same locks as an editor save.
	const saved = await saveTeamTopicBatch(userId, teamId, [{ topicId, action: "remove" }])
	if (saved.rejection) {
		return false
	}
	const [topic] = saved.removed
	if (!topic) {
		return true
	}

	// Refresh only the pages and feeds affected by the committed removal.
	const deactivatedSubscriberUserIds = saved.deactivated.map((row) => row.subscriberUserId)
	const previousTopic = { ownerId: topic.ownerId, teamId }
	const platformChanged = topic.teamId === teamId
	// Standalone writes refresh immediately. The editor refreshes all affected Dashboards together.
	await Promise.all([
		deleteTopicListenerTokens(topicId, deactivatedSubscriberUserIds),
		clearVisitorPagesOfTopic(topicId),
		clearVisitorTeamPages(teamId),
		loadTopicMentionedUserIds(topicId).then(clearUnseenCommentMentions),
		rebuildDashboardsByTopicId({
			topicIds: [topicId],
			previousTopics: [previousTopic],
			shouldDeleteSnapshots: true,
			platformChanged,
		}),
	])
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

type SaveResult = { applied: number; rejection: string | null }

// Split a second change to one Topic so it sees the effect of the first.
function distinctEdits(edits: TeamTopicEdit[]) {
	const seen = new Set<string>()
	// Stop before processing the same Topic twice.
	for (const edit of edits) {
		if (seen.has(edit.topicId)) {
			break
		}
		seen.add(edit.topicId)
	}
	return edits.slice(0, seen.size)
}

/** Commit the accepted prefix and return the first rejection in editor order. */
export async function applyTeamTopicChanges(
	userId: string,
	teamId: string,
	edits: TeamTopicEdit[],
	changes: TeamDashboardChanges,
): Promise<SaveResult> {
	let applied = 0
	let isolateFailures = false
	while (applied < edits.length) {
		// Fall back to the individual writes only if the transaction failed.
		const batch = isolateFailures ? edits.slice(applied, applied + 1) : distinctEdits(edits.slice(applied))
		const saved = await saveTeamTopicBatch(userId, teamId, batch).catch((error) => {
			reportError(error, "api-route", { teamId })
			return null
		})
		// A rolled-back batch may contain valid edits before the failing one.
		if (!saved) {
			if (batch.length === 1) {
				return { applied, rejection: "That topic couldn't be saved. Try again." }
			}
			isolateFailures = true
			continue
		}

		// Refresh only committed changes, including a partial save before a rejected edit.
		void saveSkillTeamLanguage(userId, ...saved.attached.map(({ id }) => id))
		await refreshTeamTopics(teamId, saved, changes)
		// Count only edits that committed before the first rejection.
		applied += saved.applied
		if (saved.rejection) {
			return { applied, rejection: saved.rejection }
		}
	}
	return { applied, rejection: null }
}

async function refreshTeamTopics(
	teamId: string,
	saved: Awaited<ReturnType<typeof saveTeamTopicBatch>>,
	changes: TeamDashboardChanges,
) {
	// Report subscriptions after commit and retain previous ownership for the dashboard rebuild.
	for (const { topicId, subscriberUserId } of saved.activated) {
		reportTeamSubscription(teamId, topicId, subscriberUserId)
	}
	const removed = saved.removed.map((topic) => topic.id)
	const ids = [...saved.attached.map((topic) => topic.id), ...removed]
	changes.topicIds.push(...ids)
	changes.previousTopics.push(...saved.removed.map((topic) => ({ ownerId: topic.ownerId, teamId })))
	changes.platformChanged ||= saved.attached.length > 0 || saved.removed.some((topic) => topic.teamId === teamId)

	// Invalidate page copies once and preserve other listeners' feeds.
	await Promise.all([
		ids.length ? clearVisitorPagesOfTopic(...ids) : undefined,
		removed.length ? clearVisitorTeamPages(teamId) : undefined,
		removed.length ? loadTopicMentionedUserIds(removed).then(clearUnseenCommentMentions) : undefined,
		deleteDetachedListenerTokens(saved.deactivated),
	]).catch((error) => reportError(error, "api-route", { teamId }))
}
