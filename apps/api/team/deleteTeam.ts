// deleting a team: the delete if nobody else is on it, the handover to a new leader if someone is, the team row
// delete, and the edge purge

import { type DbTransaction, db } from "@carlnotes/db"
import { clearPages } from "@carlnotes/db/clearPages"
import { deleteDashboardSnapshotRows } from "@carlnotes/db/dashboardSnapshotRows"
import { chatRoomAttachments, chatRoomClears, TEAM_DELETE_SCOPE } from "@carlnotes/db/schema/chat"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import {
	deleteStoredObjects,
	PENDING_OBJECT_DELETION_BATCH_SIZE,
	recordPendingObjectDeletions,
	toStoredObjectKeys,
} from "@carlnotes/db/store"
import { clearUnseenCommentMentions } from "@carlnotes/db/unseenCommentMentions"
import { rebuildPlatformDashboard } from "@carlnotes/pipeline/dashboardRebuild"
import { toTeamAvatarCacheTag } from "@carlnotes/server/edgePurge"
import { and, eq, inArray, ne } from "drizzle-orm"
import { isLeaderRole } from "../authorization"
import { trackBackgroundWork } from "../backgroundWork"
import { deleteChatRoomAttachmentRows, deleteMessageAttachments } from "../chat/roomAttachments"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import { loadUsername } from "../usernames"
import { lockTeam, lockTeamTopics, removeTeamMemberInTransaction, toTeamRole } from "./members"
import { deactivateTeamTopicSubscriptions } from "./teamSubscriptions"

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

	// Reserve deletion only for a sole active leader. A populated team keeps its files.
	const deletedTeamObjectKeys = await deleteTeamRow(userId, teamId)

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

// Prefer a co-leader, then the oldest remaining member. Only lock the chosen row.
async function lockTeamSuccessor(transaction: DbTransaction, teamId: string, userId: string) {
	const eligible = and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true), ne(teamMembers.userId, userId))
	const candidates = () => transaction.select({ userId: teamMembers.userId, role: teamMembers.role }).from(teamMembers)
	while (true) {
		// A leader keeps the role even if another member joined earlier.
		const [leader] = await candidates()
			.where(and(eligible, eq(teamMembers.role, "leader")))
			.limit(1)
			.for("update")
		if (leader) {
			return leader
		}
		// Break ties in join time by account ID.
		const [oldest] = await candidates()
			.where(eligible)
			.orderBy(teamMembers.createdAt, teamMembers.userId)
			.limit(1)
			.for("update")
		if (oldest) {
			return oldest
		}

		// Retry when removal raced a locking read but another member remains.
		const [remaining] = await candidates().where(eligible).limit(1)
		if (!remaining) {
			return null
		}
	}
}

// pass leadership to the oldest active member when no other leader remains, then the caller leaves
async function updateTeamLeader(userId: string, teamId: string): Promise<DeleteTeamResult> {
	// Serialize simultaneous handovers before either one locks a member.
	const newLeaderId = await db.transaction(async (transaction) => {
		if (!(await lockTeam(transaction, teamId))) {
			return null
		}
		// A concurrent removal may have left the leader alone.
		const successor = await lockTeamSuccessor(transaction, teamId, userId)
		if (!successor) {
			return null
		}

		// Promote the successor before removing the departing leader.
		if (!isLeaderRole(successor.role)) {
			await transaction
				.update(teamMembers)
				.set({ role: "leader" })
				.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, successor.userId)))
		}

		// the caller leaves through the same cleanup a removed member gets, mentions and subscriptions included
		await removeTeamMemberInTransaction(transaction, teamId, userId)
		return successor.userId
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
 * Reserve a solo team's deletion, drain its files, then delete the team and its dashboard.
 * Repeating the request resumes a partial drain under the same reservation.
 */
async function deleteTeamRow(userId: string, teamId: string): Promise<string[] | null> {
	// Lock the team before checking membership, just as a join does.
	const reserved = await db.transaction(async (transaction) => {
		if (!(await lockTeam(transaction, teamId))) {
			return false
		}

		// A second active member requires a handover. Reserve before unlocking so joins cannot race cleanup.
		const active = await transaction
			.select({ userId: teamMembers.userId })
			.from(teamMembers)
			.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
			.limit(2)
		if (active.some((member) => member.userId !== userId)) {
			return false
		}

		// Reuse an existing reservation after a partial drain.
		await transaction.insert(chatRoomClears).values({ teamId, scope: TEAM_DELETE_SCOPE }).onConflictDoNothing()
		return true
	})

	// Drain the attachments before opening the final transaction.
	if (!reserved) {
		return null
	}
	return drainReservedTeams(userId, [teamId])
}

/** Reserve a large cleanup while the caller holds the team locks. */
export async function reserveLargeTeamDeletion(transaction: DbTransaction, teamIds: string[]): Promise<boolean> {
	// A regular page has at most one batch of files.
	const [overflow] = await transaction
		.select({ id: chatRoomAttachments.id })
		.from(chatRoomAttachments)
		.where(inArray(chatRoomAttachments.teamId, teamIds))
		.limit(1)
		.offset(PENDING_OBJECT_DELETION_BATCH_SIZE)
	// A small page can finish under the existing locks.
	if (!overflow) {
		return false
	}
	// Keep joins and late uploads out of these rooms between transactions.
	await transaction
		.insert(chatRoomClears)
		.values(teamIds.map((teamId) => ({ teamId, scope: TEAM_DELETE_SCOPE })))
		.onConflictDoNothing()
	return true
}

/** Drain reserved rooms in short transactions and finish after the last batch. */
export async function drainReservedTeams(userId: string, teamIds: string[]): Promise<string[]> {
	await deleteChatRoomAttachmentRows(inArray(chatRoomAttachments.teamId, teamIds))
	return db.transaction(async (transaction) => {
		// Reacquire Topic locks after the attachment drain releases the original transaction.
		await lockTeamTopics(transaction, teamIds)
		return deleteTeamRows(transaction, userId, teamIds)
	})
}

/** Delete locked or reserved solo teams, leaving every storage key with the sweep. */
export async function deleteTeamRows(transaction: DbTransaction, userId: string, teamIds: string[]): Promise<string[]> {
	// The team locks prevent a late upload after the bounded file check.
	await deleteMessageAttachments(transaction, inArray(chatRoomAttachments.teamId, teamIds))
	await deactivateTeamTopicSubscriptions(transaction, teamIds, [userId])
	const dashboardKeys = await deleteDashboardSnapshotRows(
		transaction,
		teamIds.map((subjectId) => ({ dashboardKind: "teamDashboard", subjectId })),
	)

	// Record each non-null avatar once on the transaction that removes its team.
	const deleted = await transaction
		.delete(teams)
		.where(inArray(teams.id, teamIds))
		.returning({ objectKey: teams.avatarKey })
	const avatarKeys = toStoredObjectKeys(deleted)
	await recordPendingObjectDeletions({ handle: transaction, objectKeys: avatarKeys })
	return [...dashboardKeys, ...avatarKeys]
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
