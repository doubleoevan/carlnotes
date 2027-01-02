// team membership: who holds

import { PLANS, type Plan } from "@carlnotes/contracts/plans"
import { type DbHandle, type DbTransaction, db } from "@carlnotes/db"
import { chatRoomClears, chatRoomMentions, chatRoomMessages, TEAM_DELETE_SCOPE } from "@carlnotes/db/schema/chat"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { countActiveTeamMembers } from "@carlnotes/db/teamMembers"
import { clearUnseenCommentMentions } from "@carlnotes/db/unseenCommentMentions"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, count, eq, inArray, or, sql } from "drizzle-orm"
import { isAdminRole, isLeaderRole } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import { clearTeamMemberPages } from "../edgeCache"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import { deactivateTeamTopicSubscriptions, reportTeamSubscription, subscribeTeamMember } from "./teamSubscriptions"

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

/** Lock all held Topics in the same order as a takeover before changing Team membership. */
export async function lockTeam(transaction: DbTransaction, teamId: string): Promise<boolean> {
	await lockTeamTopics(transaction, [teamId])
	// Confirm the Team survived while waiting for its Topics.
	const [teamRow] = await transaction.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update")
	return teamRow !== undefined
}

/** Lock a page of Teams' Topics in a single order without returning their IDs to the app. */
export async function lockTeamTopics(transaction: DbTransaction, teamIds: string[]): Promise<void> {
	const shares = transaction
		.select({ id: teamTopics.topicId })
		.from(teamTopics)
		.where(inArray(teamTopics.teamId, teamIds))
	// Lock the owned and shared Topics together in ascending order.
	const heldTopics = transaction
		.select({ id: topics.id })
		.from(topics)
		.where(or(inArray(topics.teamId, teamIds), inArray(topics.id, shares)))
		.orderBy(topics.id)
		.for("no key update")
	await transaction.execute(sql`select count(*) from (${heldTopics}) as held_topics`)
}

/**
 * Joins a user to the team, writing the membership and a non-active email subscription per team topic in one transaction.
 * The invite acceptance and any later join path both come through here.
 */
export async function joinTeam(userId: string, teamId: string, invitedByUserId: string | null): Promise<boolean> {
	// the team member limit reads the best plan among the team's leaders
	const memberLimit = await teamMemberLimit(teamId)

	// the member limit check and the team membership write share one transaction.
	const subscribedTopicIds = await db.transaction(async (transaction) => {
		// Serialize joins with Team deletion and Topic transfers.
		if (!(await lockTeam(transaction, teamId))) {
			return false
		}

		// A deletion may span several transactions while it drains the team's files.
		const [deletion] = await transaction
			.select({ teamId: chatRoomClears.teamId })
			.from(chatRoomClears)
			.where(and(eq(chatRoomClears.teamId, teamId), eq(chatRoomClears.scope, TEAM_DELETE_SCOPE)))
		if (deletion) {
			return false
		}

		// Apply the team limit under the same lock.
		const memberCount = await countActiveTeamMembers(teamId, transaction)
		if (memberLimit !== null && memberCount >= memberLimit) {
			return false
		}

		// the team membership and its delivery rows are written together, and a waiting request row activates
		await transaction
			.insert(teamMembers)
			.values({ teamId, userId, invitedByUserId })
			.onConflictDoUpdate({ target: [teamMembers.teamId, teamMembers.userId], set: { isActive: true } })
		// one subscription per team topic, active so the topic reaches them, with email off until they turn it on
		return subscribeTeamMember(transaction, teamId, userId)
	})

	// Emit nothing if a later batch or the commit failed.
	if (!subscribedTopicIds) {
		return false
	}
	for (const topicId of subscribedTopicIds) {
		reportTeamSubscription(teamId, topicId, userId)
	}
	// Refresh the Team and profile now that the membership is visible.
	await clearTeamMemberPages({ teamId, userId })
	return true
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
	// Wait for pending Topic attachments before reading the subscriptions this departure ends.
	await lockTeam(transaction, teamId)
	await transaction.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, removeUserId)))
	await deactivateTeamTopicSubscriptions(transaction, [teamId], [removeUserId])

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
