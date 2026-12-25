// deleting a team: the delete if nobody else is on it, the handover to a new leader if someone is, the team row
// delete, and the edge purge

import { type DbTransaction, db } from "@carlnotes/db"
import { clearPages } from "@carlnotes/db/clearPages"
import { deleteDashboardSnapshotRows } from "@carlnotes/db/dashboardSnapshotRows"
import { chatRoomAttachments } from "@carlnotes/db/schema/chat"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { deleteStoredObjects, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { clearUnseenCommentMentions } from "@carlnotes/db/unseenCommentMentions"
import { rebuildPlatformDashboard } from "@carlnotes/pipeline/dashboardRebuild"
import { toTeamAvatarCacheTag } from "@carlnotes/server/edgePurge"
import { and, eq } from "drizzle-orm"
import { isLeaderRole } from "../authorization"
import { trackBackgroundWork } from "../backgroundWork"
import { deleteChatRoomAttachmentRows } from "../chat/roomAttachments"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import { loadUsername } from "../usernames"
import { deactivateTeamTopicSubscriptions, removeTeamMemberInTransaction, toTeamRole } from "./members"

// the result of deleting a team with one leader: gone, or surviving under whoever leads it now
export type DeleteTeamResult =
	| { status: "deleted" }
	| { status: "handedOver"; newLeaderUsername: string }
	| { status: "forbidden" }

/**
 * Deletes a team with no leader outright, and hands a populated one to a new leader while the caller leaves.
 */
export async function deleteTeam(userId: string, teamId: string): Promise<DeleteTeamResult> {
	if (!isLeaderRole(await toTeamRole(userId, teamId))) {
		return { status: "forbidden" }
	}

	// the count and the delete share one transaction over the locked team row, since a team member joining
	// concurrently would otherwise keep active subscriptions to topics that the team deletion gives back to their owner
	const deletedTeamObjectKeys = await db.transaction(async (transaction) => {
		const [teamRow] = await transaction.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update")
		if (!teamRow) {
			return null
		}

		// any other active team members mean the team is not deleted
		const teamMemberRows = await transaction
			.select({ userId: teamMembers.userId })
			.from(teamMembers)
			.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
		if (teamMemberRows.some((memberRow) => memberRow.userId !== userId)) {
			return null
		}

		// delivery ends before the row is deleted, while the team membership list still shows who to deactivate
		await deactivateTeamTopicSubscriptions(
			transaction,
			teamId,
			teamMemberRows.map((memberRow) => memberRow.userId),
		)
		return deleteTeamRow(transaction, teamId)
	})

	// the team outlived the delete because someone else is on it, so the caller assigns it to a new team leader
	if (!deletedTeamObjectKeys) {
		return updateTeamLeader(userId, teamId)
	}

	// delete the team's stored objects once the row is gone, without waiting for the deletes. a failed delete stays
	// recorded as pending
	trackBackgroundWork(deleteStoredObjects(deletedTeamObjectKeys))

	// clear the caller's own news that showed the team's topics and the team's page copy, and purge it from the edge
	await clearOwnTopicUpdates(userId)
	await rebuildPlatformDashboard(true)
	await purgeDeletedTeamsAtEdge([teamId])
	return { status: "deleted" }
}

// pass leadership to the oldest active member when no other leader remains, then the caller leaves
async function updateTeamLeader(userId: string, teamId: string): Promise<DeleteTeamResult> {
	// one transaction over locked member rows, so a concurrent change to those rows lands before the
	// handover or after it, never inside it
	const newLeaderId = await db.transaction(async (transaction) => {
		const memberRows = await transaction
			.select({ userId: teamMembers.userId, role: teamMembers.role, createdAt: teamMembers.createdAt })
			.from(teamMembers)
			.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
			.for("update")
		// the team members who stay. a team with no other member has no one to pass the leader role to
		const otherMembers = memberRows.filter((memberRow) => memberRow.userId !== userId)
		if (otherMembers.length === 0) {
			return null
		}

		// an existing co-leader already holds the team. otherwise the longest-standing member takes it
		let newLeaderId = otherMembers.find((memberRow) => isLeaderRole(memberRow.role))?.userId
		if (!newLeaderId) {
			const [oldestMember] = [...otherMembers].sort(
				(a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.userId.localeCompare(b.userId),
			)
			newLeaderId = oldestMember?.userId ?? ""
			await transaction
				.update(teamMembers)
				.set({ role: "leader" })
				.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, newLeaderId)))
		}

		// the caller leaves through the same cleanup a removed member gets, mentions and subscriptions included
		await removeTeamMemberInTransaction(transaction, teamId, userId)
		return newLeaderId
	})

	// the members left concurrently, and then there was nobody to hand the team to
	if (!newLeaderId) {
		return { status: "forbidden" }
	}

	// the caller left the team, so clear their cached comment mentions and their own news that showed the team's topics
	await Promise.all([clearUnseenCommentMentions([userId]), clearOwnTopicUpdates(userId)])
	return { status: "handedOver", newLeaderUsername: (await loadUsername(newLeaderId)) ?? "" }
}

/**
 * Deletes a team row with its chat room attachment rows and its Team Dashboard's snapshots, records their object keys
 * as pending on the transaction, and returns the keys.
 */
export async function deleteTeamRow(transaction: DbTransaction, teamId: string): Promise<string[]> {
	// delete the chat room attachment rows and the Team Dashboard's snapshots, then the team row
	const chatRoomAttachmentKeys = await deleteChatRoomAttachmentRows(transaction, eq(chatRoomAttachments.teamId, teamId))
	const dashboardImageKeys = await deleteDashboardSnapshotRows(transaction, [
		{ dashboardKind: "teamDashboard", subjectId: teamId },
	])
	const [deletedTeamRow] = await transaction
		.delete(teams)
		.where(eq(teams.id, teamId))
		.returning({ avatarKey: teams.avatarKey })

	// record the avatar key, if the team had one
	if (!deletedTeamRow?.avatarKey) {
		return [...chatRoomAttachmentKeys, ...dashboardImageKeys]
	}
	await recordPendingObjectDeletions({ handle: transaction, objectKeys: [deletedTeamRow.avatarKey] })
	return [...chatRoomAttachmentKeys, ...dashboardImageKeys, deletedTeamRow.avatarKey]
}

/**
 * Clears deleted teams' page and Team Dashboard copies, then purges their avatars, pages, and Team Dashboards from the
 * edge in one call.
 */
export function purgeDeletedTeamsAtEdge(teamIds: string[]): Promise<void> {
	return clearPages({
		teamIds,
		dashboardSubjects: teamIds.map((teamId) => ({ dashboardKind: "teamDashboard", subjectId: teamId })),
		extraCacheTags: teamIds.map(toTeamAvatarCacheTag),
	})
}
