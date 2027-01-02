// team membership: who holds

import { PLANS, type Plan } from "@carlnotes/contracts/plans"
import { type DbHandle, type DbTransaction, db } from "@carlnotes/db"
import { lockTopics } from "@carlnotes/db/personalSourcesLocks"
import { chatRoomMentions, chatRoomMessages } from "@carlnotes/db/schema/chat"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { countActiveTeamMembers } from "@carlnotes/db/teamMembers"
import { clearUnseenCommentMentions } from "@carlnotes/db/unseenCommentMentions"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, count, eq, inArray, not, notInArray } from "drizzle-orm"
import { isAdminRole, isLeaderRole } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import { clearTeamMemberPages } from "../edgeCache"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import { deletePodcastFeedTokens } from "../podcast/podcastFeedTokens"
import { updateTopicSubscriberCounts } from "../topic/subscriberCounts"

/**
 * The user's role on a team, or null for a non-member. The one team authority answer routes build on.
 */
export async function toTeamRole(
	userId: string | null,
	teamId: string,
	handle: DbHandle = db,
): Promise<"leader" | "member" | null> {
	// a signed-out user is not a team member
	if (!userId) {
		return null
	}

	// the team membership row has the team role. only an active member can be a team member
	const [membership] = await handle
		.select({ role: teamMembers.role })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
		.limit(1)
	return membership?.role ?? null
}

/**
 * Joins a user to the team, writing the membership and a non-active email subscription per team topic in one transaction.
 * The invite acceptance and any later join path both come through here.
 */
export async function joinTeam(userId: string, teamId: string, invitedByUserId: string | null): Promise<boolean> {
	// the team member limit reads the best plan among the team's leaders
	const memberLimit = await teamMemberLimit(teamId)

	// the member limit check and the team membership write share one transaction.
	const isJoined = await db.transaction(async (transaction) => {
		// the team is locked first, so a join lands either completely before its team is deleted or not at all
		if (!(await lockTeam(transaction, teamId))) {
			return false
		}

		// stop at the member limit
		const memberCount = await countActiveTeamMembers(teamId, transaction)
		if (memberLimit !== null && memberCount >= memberLimit) {
			return false
		}

		// the team membership and its delivery rows are written together, and a waiting request row activates
		await transaction
			.insert(teamMembers)
			.values({ teamId, userId, invitedByUserId })
			.onConflictDoUpdate({ target: [teamMembers.teamId, teamMembers.userId], set: { isActive: true } })
		// one active subscription per team topic, with email off until the new member turns it on
		await saveTeamTopicSubscriptions(transaction, teamId, [userId], await loadTeamTopics(transaction, teamId))
		return true
	})

	// the team's page and the new member's profile show the membership
	if (isJoined) {
		await clearTeamMemberPages({ teamId, userId })
	}
	return isJoined
}

/**
 * Ask to join the team, writes a team member row that isn't active for a team leader to toggle on.
 * False if there is no such team or the user already belongs, and a repeat ask is the same single row.
 */
export async function requestToJoinTeam({
	userId,
	teamId,
	analyticsProperties,
}: {
	userId: string
	teamId: string
	analyticsProperties?: AnalyticsProperties
}): Promise<boolean> {
	// the team must exist, and the user must not already be an active team member
	const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId))
	if (!team || (await toTeamRole(userId, teamId)) !== null) {
		return false
	}

	// the waiting row, and the ask reported
	await db.insert(teamMembers).values({ teamId, userId, isActive: false }).onConflictDoNothing()
	trackEvent("team_join_requested", userId, { ...analyticsProperties, teamId })
	return true
}

/**
 * Delete the user's join team request. Their non-active team membership row is deleted.
 */
export async function deleteJoinTeamRequest(userId: string, teamId: string): Promise<void> {
	await db
		.delete(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId), eq(teamMembers.isActive, false)))
}

/**
 * A team leader can approve a join request by toggling the user's team member status to active.
 */
export async function approveJoinTeamRequest(
	userId: string,
	teamId: string,
	joinUserId: string,
): Promise<"joined" | "forbidden" | "limited"> {
	// only a leader can approve a join request
	if (!isLeaderRole(await toTeamRole(userId, teamId))) {
		return "forbidden"
	}

	// only someone who asked to join has a team member row that isn't active
	const [request] = await db
		.select({ userId: teamMembers.userId })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, joinUserId), eq(teamMembers.isActive, false)))
	if (!request) {
		return "forbidden"
	}

	// accepting a join request activates the team member row or writes an error message if the team is at its limit
	return (await joinTeam(joinUserId, teamId, userId)) ? "joined" : "limited"
}

/**
 * Locks a team with its topics before the first write. Returns false if the team is gone. The topics come first, as in
 * every write that changes the team of a topic. Read the topics after this, because one can have left meanwhile.
 */
export async function lockTeam(transaction: DbTransaction, teamId: string): Promise<boolean> {
	await lockTeamTopics(transaction, teamId)
	const [teamRow] = await transaction.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update")
	return teamRow !== undefined
}

// locks the topics that the team has now, as a takeover locks its topic before the first write
async function lockTeamTopics(transaction: DbTransaction, teamId: string): Promise<void> {
	const teamTopicRows = await loadTeamTopics(transaction, teamId)
	await lockTopics(
		transaction,
		teamTopicRows.map((teamTopicRow) => teamTopicRow.id),
	)
}

// the topics the team has: its own plus the ones it shares
async function loadTeamTopics(
	transaction: DbTransaction,
	teamId: string,
): Promise<{ id: string; frequency: (typeof topics.$inferSelect)["frequency"] }[]> {
	// the topics the team owns and can edit
	const ownedTopicRows = await transaction
		.select({ id: topics.id, frequency: topics.frequency })
		.from(topics)
		.where(eq(topics.teamId, teamId))

	// the shared team topics that the team does not own and can't edit
	const sharedTopicRows = await transaction
		.select({ id: topics.id, frequency: topics.frequency })
		.from(teamTopics)
		.innerJoin(topics, eq(topics.id, teamTopics.topicId))
		.where(eq(teamTopics.teamId, teamId))
	return [...ownedTopicRows, ...sharedTopicRows]
}

/**
 * Subscribes team members to the team topics with email off.
 */
export async function saveTeamTopicSubscriptions(
	transaction: DbTransaction,
	teamId: string,
	userIds: string[],
	teamTopics: { id: string; frequency: (typeof topics.$inferSelect)["frequency"] }[],
): Promise<void> {
	// nothing to write with no members or no topics
	if (userIds.length === 0 || teamTopics.length === 0) {
		return
	}

	// every user-topic pair goes into one multi-row upsert instead of a round-trip each
	const topicRows = teamTopics.flatMap((teamTopic) =>
		userIds.map((userId) => ({
			topicId: teamTopic.id,
			subscriberUserId: userId,
			isEmailEnabled: false,
			frequency: teamTopic.frequency,
		})),
	)
	// an already active subscription is left alone, so the rows returned are the ones the team made
	const savedSubscriptionRows = await transaction
		.insert(subscriptions)
		.values(topicRows)
		.onConflictDoUpdate({
			target: [subscriptions.topicId, subscriptions.subscriberUserId],
			set: { isActive: true },
			setWhere: not(subscriptions.isActive),
		})
		.returning({ topicId: subscriptions.topicId, subscriberUserId: subscriptions.subscriberUserId })

	// update each topic's subscriber count
	await updateTopicSubscriberCounts(
		teamTopics.map((topic) => topic.id),
		transaction,
	)

	// report each subscription the team made, keyed to its subscriber
	for (const savedSubscriptionRow of savedSubscriptionRows) {
		trackEvent("topic_subscribed", savedSubscriptionRow.subscriberUserId, {
			entryPoint: "web",
			subscriptionSource: "team",
			topicId: savedSubscriptionRow.topicId,
			teamId,
		})
	}
}

/**
 * Remove a team member. A leader removes anyone. A member removes only themself.
 * A team must have at least one leader, so a leader cannot remove themself if they are the only leader.
 */
export async function removeTeamMember(
	userId: string,
	teamId: string,
	removeUserId: string,
): Promise<"removed" | "forbidden" | "lastLeader"> {
	// you can remove a user if you are a leader or yourself if you are not the only leader
	const teamRole = await toTeamRole(userId, teamId)
	if (userId !== removeUserId && !isLeaderRole(teamRole)) {
		return "forbidden"
	}
	if (!teamRole) {
		return "forbidden"
	}

	// a leader cannot remove themself if they are the only leader
	if (isLeaderRole(await toTeamRole(removeUserId, teamId)) && (await teamLeaderCount(teamId)) <= 1) {
		return "lastLeader"
	}

	// the team member row and their chat mentions are deleted, and their cached comment mentions, their own news that
	// showed the team's topics, and the pages that showed the membership are cleared at the origin and the edge
	await db.transaction((transaction) => removeTeamMemberInTransaction(transaction, teamId, removeUserId))
	await Promise.all([
		clearUnseenCommentMentions([removeUserId]),
		clearOwnTopicUpdates(removeUserId),
		clearTeamMemberPages({ teamId, userId: removeUserId }),
	])
	return "removed"
}

/**
 * Deletes a member's row, deactivates their team-topic subscriptions, and drops their waiting chat mentions,
 * within the caller's transaction.
 */
export async function removeTeamMemberInTransaction(
	transaction: DbTransaction,
	teamId: string,
	removeUserId: string,
): Promise<void> {
	// the subscriptions first, because their write locks the team's topics
	await deactivateTeamTopicSubscriptions(transaction, teamId, [removeUserId])
	await transaction.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, removeUserId)))

	// the chat mentions still waiting for them, found through the team's own chat room messages to be deleted.
	// only their chat mentions are deleted, leaving the messages themselves for the rest of the chat room
	const teamMessageIds = transaction
		.select({ id: chatRoomMessages.id })
		.from(chatRoomMessages)
		.where(eq(chatRoomMessages.teamId, teamId))
	await transaction
		.delete(chatRoomMentions)
		.where(and(eq(chatRoomMentions.userId, removeUserId), inArray(chatRoomMentions.messageId, teamMessageIds)))
}

/**
 * Deactivates a team member's subscriptions on the team's topics.
 * A team member that the topic can still reach through another of their teams keeps their subscription to it.
 * A topic that another of their teams owns keeps their subscription to it.
 * A topic the team member owns themself keeps their subscription to it.
 */
export async function deactivateTeamTopicSubscriptions(
	transaction: DbTransaction,
	teamId: string,
	userIds: string[],
): Promise<void> {
	// nothing to deactivate on a team with no topics or no members. a takeover can have taken a topic out of the team
	// while this waited for its lock
	await lockTeamTopics(transaction, teamId)
	const teamTopicIds = (await loadTeamTopics(transaction, teamId)).map((topicRow) => topicRow.id)
	if (teamTopicIds.length === 0 || userIds.length === 0) {
		return
	}

	// a team member that the topic can still reach through another of their teams keeps their subscription to it
	// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
	const subscribedTopicIds = (userId: string) =>
		transaction
			.select({ topicId: teamTopics.topicId })
			.from(teamTopics)
			.innerJoin(teamMembers, and(eq(teamMembers.teamId, teamTopics.teamId), eq(teamMembers.isActive, true)))
			.where(and(eq(teamMembers.userId, userId), notInArray(teamTopics.teamId, [teamId])))
	// a topic another of their teams owns keeps their subscription to it
	// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
	const teamOwnedTopicIds = (userId: string) =>
		transaction
			.select({ topicId: topics.id })
			.from(topics)
			.innerJoin(teamMembers, and(eq(teamMembers.teamId, topics.teamId), eq(teamMembers.isActive, true)))
			.where(and(eq(teamMembers.userId, userId), notInArray(topics.teamId, [teamId])))
	// a topic the team member owns themself keeps their subscription to it
	// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
	const userOwnedTopicIds = (userId: string) =>
		transaction.select({ topicId: topics.id }).from(topics).where(eq(topics.ownerId, userId))

	// the rows deactivate instead of being deleted, and the user's podcast feed token for each of those topics is deleted
	for (const userId of userIds) {
		const deactivatedSubscriptionRows = await transaction
			.update(subscriptions)
			.set({ isActive: false, isEmailEnabled: false })
			.where(
				and(
					inArray(subscriptions.topicId, teamTopicIds),
					eq(subscriptions.subscriberUserId, userId),
					notInArray(subscriptions.topicId, subscribedTopicIds(userId)),
					notInArray(subscriptions.topicId, teamOwnedTopicIds(userId)),
					notInArray(subscriptions.topicId, userOwnedTopicIds(userId)),
				),
			)
			.returning({ topicId: subscriptions.topicId })
		await deletePodcastFeedTokens(
			deactivatedSubscriptionRows.map((row) => row.topicId),
			userId,
			transaction,
		)
	}
	await updateTopicSubscriberCounts(teamTopicIds, transaction)
}

/**
 * Set a team member's role. Only a team leader can update a member's role, and the last leader cannot demote themself.
 */
export async function setTeamMemberRole(
	actingUserId: string,
	teamId: string,
	targetUserId: string,
	role: "leader" | "member",
): Promise<"saved" | "forbidden" | "lastLeader"> {
	if (!isLeaderRole(await toTeamRole(actingUserId, teamId))) {
		return "forbidden"
	}
	// demoting the last leader would leave the team with no leader and is not allowed
	const isRoleDemotion = !isLeaderRole(role)
	if (isRoleDemotion && isLeaderRole(await toTeamRole(targetUserId, teamId)) && (await teamLeaderCount(teamId)) <= 1) {
		return "lastLeader"
	}

	// update the team member's role, which the team's page and the member's profile show
	await db
		.update(teamMembers)
		.set({ role })
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, targetUserId)))
	await clearTeamMemberPages({ teamId, userId: targetUserId })
	return "saved"
}

// how many leaders the team has
async function teamLeaderCount(teamId: string): Promise<number> {
	const [teamLeaderRow] = await db
		.select({ count: count() })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, "leader"), eq(teamMembers.isActive, true)))
	return teamLeaderRow?.count ?? 0
}

// the team member limit from the best plan among the team's leaders, or null for unlimited
async function teamMemberLimit(teamId: string): Promise<number | null> {
	// the team leaders' plans, sorted so a paying leader lifts the member limit for the whole team
	const teamLeaderPlanRows = await db
		.select({ plan: users.plan, role: users.role })
		.from(teamMembers)
		.innerJoin(users, eq(users.id, teamMembers.userId))
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, "leader"), eq(teamMembers.isActive, true)))

	// return the highest limit of all the team leaders' plans
	let highestLimit: number | null = 0
	for (const planRow of teamLeaderPlanRows) {
		// an admin leader means no limit at all
		if (isAdminRole(planRow.role)) {
			return null
		}

		// an unlimited plan among team leaders returns null for unlimited
		const planLimit = PLANS[planRow.plan as Plan].teamMemberLimit
		if (planLimit === null) {
			return null
		}
		highestLimit = Math.max(highestLimit ?? 0, planLimit)
	}
	return highestLimit
}
