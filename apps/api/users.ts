// closing a user account, whether an admin does it from the console or the user does it from their own account page

import { toChunks } from "@carlnotes/contracts/arrays"
import { inviteAccessPayload, notificationsEmailPayload } from "@carlnotes/contracts/payloads"
import { db } from "@carlnotes/db"
import { deleteDashboardSnapshotRows, toPersonalDashboardSubjects } from "@carlnotes/db/dashboardSnapshotRows"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { refreshSessionUser, revokeUserSessions } from "@carlnotes/db/sessions"
import { deleteStoredObjects, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { deleteUncheckedImage } from "@carlnotes/db/uncheckedImages"
import { deleteLiteLLMKey } from "@carlnotes/models/litellmProxy"
import { rebuildPlatformDashboard, rebuildTopicDashboards } from "@carlnotes/pipeline/dashboardRebuild"
import { trackEvent } from "@carlnotes/server/analytics"
import { purgeEdgeCacheTagAfterDeletion } from "@carlnotes/server/edgePurge"
import { reportError } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm"
import { Hono } from "hono"
import { revokeAppleTokens } from "./appleProvider"
import { loadAppleProviderOptions } from "./auth"
import { isAllowed } from "./authorization"
import { cancelUserSubscription } from "./billing"
import { loadChatAttachmentObjectKeys } from "./chat/chatAttachmentReads"
import { type AnalyticsProperties, type AppEnv, currentUser, toAnalyticsProperties } from "./currentUser"
import { clearPages, toUserAvatarCacheTag } from "./edgeCache"
import { deleteRevenueCatCustomer } from "./storeBilling"
import { deleteTeamRow, purgeDeletedTeamAtEdge } from "./team/deleteTeam"
import { type DeletedTopicCleanup, deleteTopic } from "./topic/deleteTopic"
import { loadTopicPostObjectKeys } from "./topicPost/topicPostObjectKeys"

// the error that both close routes send with a 503 while Redis is unreachable
const ACCOUNT_CLOSE_UNAVAILABLE_TEXT = "closing an account is unavailable for a moment. try again"

/**
 * Saves whether a user gets the notifications email, on their row and in their sessions.
 */
export async function saveNotificationsEmailSwitch(userId: string, isEnabled: boolean): Promise<void> {
	await db.update(users).set({ isNotificationsEmailEnabled: isEnabled }).where(eq(users.id, userId))
	await refreshSessionUser(userId)
}

// promote a new leader to the team if the user is the only leader and there are more than one team member
async function setNewTeamLeaders(userId: string): Promise<void> {
	// the teams they lead where no other active leader remains
	const leaderTeamIds = db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.role, "leader"), eq(teamMembers.isActive, true)))
	const onlyLeaderTeamRows = await db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(
			and(inArray(teamMembers.teamId, leaderTeamIds), eq(teamMembers.role, "leader"), eq(teamMembers.isActive, true)),
		)
		.groupBy(teamMembers.teamId)
		.having(eq(count(), 1))

	// Select the oldest active successor in each team. Keep a stable tie-breaker for equal join times.
	const promoted = new Set<string>()
	for (let start = 0; start < onlyLeaderTeamRows.length; start += 500) {
		const ids = onlyLeaderTeamRows.slice(start, start + 500).map((row) => row.teamId)
		const successors = db
			.selectDistinctOn([teamMembers.teamId], { teamId: teamMembers.teamId, userId: teamMembers.userId })
			.from(teamMembers)
			.where(and(inArray(teamMembers.teamId, ids), eq(teamMembers.isActive, true), ne(teamMembers.userId, userId)))
			.orderBy(teamMembers.teamId, asc(teamMembers.createdAt), teamMembers.userId)
		const rows = await db
			.update(teamMembers)
			.set({ role: "leader" })
			.where(sql`(${teamMembers.teamId},${teamMembers.userId}) in ${successors}`)
			.returning({ teamId: teamMembers.teamId })
		for (const row of rows) {
			promoted.add(row.teamId)
		}
	}
	for (const { teamId } of onlyLeaderTeamRows) {
		if (promoted.has(teamId)) {
			continue
		}

		// nobody else is on the team, so it is deleted with the account, its avatar and chat room attachment keys
		// recorded in the same transaction. its topics return to their topic owners
		const deletedTeamObjectKeys = await db.transaction((transaction) => deleteTeamRow(transaction, teamId))

		// delete the team's objects too, and purge its avatar and Team Dashboard from the edge
		await deleteStoredObjects(deletedTeamObjectKeys)
		await purgeDeletedTeamAtEdge(teamId)
	}
}

/**
 * Closes an account and everything it owns, or returns "missing" if there is no such user.
 * Returns "unavailable" with nothing deleted if a configured Redis is unreachable at the first sign-out.
 * Whatever can still spend money is canceled first, so a user cannot get charged without a row to explain it.
 */
export async function deleteUser(
	actingUserId: string,
	targetUserId: string,
	analyticsProperties: AnalyticsProperties,
): Promise<"deleted" | "missing" | "unavailable"> {
	// sign the account out of Redis before anything else and stop if a configured Redis is unreachable.
	// the user row's cascade deletes the Postgres sessions and never the Redis sessions
	const isUserSessionsRevoked = await revokeUserSessions(targetUserId)
	if (!isUserSessionsRevoked && Bun.env.REDIS_URL) {
		return "unavailable"
	}

	// a team this user leads alone is settled before the row is deleted, so the deletion is never held up
	await setNewTeamLeaders(targetUserId)

	const [user] = await db
		.select({ id: users.id, litellmVirtualKey: users.litellmVirtualKey })
		.from(users)
		.where(eq(users.id, targetUserId))
	if (!user) {
		return "missing"
	}

	// the two things that can still spend money go first, while the account is whole
	await cancelUserSubscription(targetUserId)
	if (user.litellmVirtualKey) {
		await deleteLiteLLMKey(user.litellmVirtualKey)
	}

	// each owned topic goes through the topic delete
	const ownedTopics = await db.select({ id: topics.id }).from(topics).where(eq(topics.ownerId, targetUserId))
	await deleteOwnedTopics(ownedTopics, actingUserId, analyticsProperties)

	// sign out again any session cached while the account was closing.
	// the steps above cannot run twice, so a failed sign-out is reported and the close goes on
	const isUserSessionsRevokedAgain = await revokeUserSessions(targetUserId)
	if (!isUserSessionsRevokedAgain && Bun.env.REDIS_URL) {
		reportError(new Error("could not sign a closing account out of redis"), "api-route", { userId: targetUserId })
	}

	// revoke the account's Sign in with Apple tokens while its accounts rows still exist.
	// a failed revoke is reported, and the close goes on
	await revokeAppleTokens(await loadAppleProviderOptions(), targetUserId)

	// delete the account's RevenueCat customer while its users row still names it.
	// a failed delete is reported, and the close goes on
	await deleteRevenueCatCustomer(targetUserId).catch((error: unknown) => {
		reportError(error, "api-route", { userId: targetUserId })
	})

	// record the keys of everything kept in chat, on any topic, of the topic posts written on other users' topics, of
	// the Dashboards' share images, of the avatar, and of the user's unchecked avatar, then delete the user row
	// and the unchecked image's row in one transaction, so the keys survive the cascade
	const { deletedUserRow, objectKeys } = await db.transaction(async (transaction) => {
		const chatAttachmentObjectKeys = await loadChatAttachmentObjectKeys({ userId: targetUserId }, transaction)
		const topicPostObjectKeys = await loadTopicPostObjectKeys({ authorUserId: targetUserId }, transaction)
		const dashboardImageKeys = await deleteDashboardSnapshotRows(transaction, toPersonalDashboardSubjects(targetUserId))
		const [deletedUserRow] = await transaction.delete(users).where(eq(users.id, targetUserId)).returning({
			litellmVirtualKey: users.litellmVirtualKey,
			avatarKey: users.avatarKey,
			uncheckedAvatarKey: users.uncheckedAvatarKey,
		})
		await deleteUncheckedImage(transaction, { subjectKind: "userAvatar", subjectId: targetUserId })

		// every key as pending
		const objectKeys = [
			...chatAttachmentObjectKeys,
			...topicPostObjectKeys,
			...dashboardImageKeys,
			...(deletedUserRow?.avatarKey ? [deletedUserRow.avatarKey] : []),
			...(deletedUserRow?.uncheckedAvatarKey ? [deletedUserRow.uncheckedAvatarKey] : []),
		]
		await recordPendingObjectDeletions({ handle: transaction, objectKeys })
		return { deletedUserRow, objectKeys }
	})

	// delete the objects once the row is gone
	await rebuildPlatformDashboard(true)
	await deleteStoredObjects(objectKeys)

	// delete a LiteLLM key that was stored while the account was closing.
	// a failed delete is reported, and the close goes on
	if (deletedUserRow?.litellmVirtualKey && deletedUserRow.litellmVirtualKey !== user.litellmVirtualKey) {
		await deleteLiteLLMKey(deletedUserRow.litellmVirtualKey).catch((error: unknown) => {
			console.error(`could not delete the litellm key stored while closing the account of user ${targetUserId}`, error)
			reportError(error, "api-route", { userId: targetUserId })
		})
	}

	// clear the profile and the Topic and Podcast Dashboards, with the account's avatar at the edge, now that the row
	// is gone
	await clearPages({
		profileUserIds: [targetUserId],
		dashboardSubjects: toPersonalDashboardSubjects(targetUserId),
		extraCacheTags: [toUserAvatarCacheTag(targetUserId)],
	})

	// the row is gone, so this analytics event is the only record of who closed it
	trackEvent("account_deleted", actingUserId, {
		...analyticsProperties,
		targetUserId,
		isSelf: actingUserId === targetUserId,
	})
	return "deleted"
}

// closing an account: an admin closing someone else's, and a user closing their own
export const usersRoute = new Hono<AppEnv>()
	.delete("/admin/users/:id", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// closing someone else's account is admin only
		if (!(await isAllowed(userId, "admin:deleteUser"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		// an admin closes their own account from their account page. the admin console never deletes the current user
		if (context.req.param("id") === userId) {
			return context.json({ error: "close your own account from the account page" }, 409)
		}
		// close the account or send a 503 if a configured Redis is unreachable
		const deleteUserResult = await deleteUser(userId, context.req.param("id"), toAnalyticsProperties(context))
		if (deleteUserResult === "unavailable") {
			return context.json({ error: ACCOUNT_CLOSE_UNAVAILABLE_TEXT }, 503)
		}
		return deleteUserResult === "deleted" ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.post("/users/me/invite-access", zValidator("json", inviteAccessPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// write the setting to the row, then to the user's sessions
		await db
			.update(users)
			.set({ inviteAccess: context.req.valid("json").inviteAccess })
			.where(eq(users.id, userId))
		await refreshSessionUser(userId)
		return context.json({ ok: true })
	})
	.post("/users/me/notifications-email", zValidator("json", notificationsEmailPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		await saveNotificationsEmailSwitch(userId, context.req.valid("json").isEnabled)
		return context.json({ ok: true })
	})
	.delete("/users/me", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// close the user's own account or send a 503 if a configured Redis is unreachable.
		// an account already gone counts as closed
		const deleteUserResult = await deleteUser(userId, userId, toAnalyticsProperties(context))
		if (deleteUserResult === "unavailable") {
			return context.json({ error: ACCOUNT_CLOSE_UNAVAILABLE_TEXT }, 503)
		}
		return context.json({ ok: true })
	})

// Keep featured-order updates serial. Release the cache work and its snapshots four topics at a time.
async function deleteOwnedTopics(
	ownedTopics: { id: string }[],
	actingUserId: string,
	analyticsProperties: AnalyticsProperties,
): Promise<void> {
	const failures: unknown[] = []
	const tags = new Set<string>()
	const subjects = new Map<string, DeletedTopicCleanup["topic"]>()
	async function attempt(action: () => Promise<unknown>): Promise<void> {
		try {
			await action()
		} catch (error) {
			failures.push(error)
		}
	}
	for (const group of toChunks(ownedTopics, 4)) {
		const batch: DeletedTopicCleanup[] = []
		try {
			for (const topic of group) {
				await deleteTopic(actingUserId, topic.id, analyticsProperties, batch)
			}
		} catch (error) {
			failures.push(error)
		}
		// Finish every committed deletion before propagating failures.
		for (const entry of batch) {
			const { ownerId, teamId } = entry.topic
			subjects.set(JSON.stringify([ownerId, teamId]), entry.topic)
		}
		await Promise.all(batch.map((entry) => attempt(() => entry.cleanup(tags))))
		await attempt(() => deleteStoredObjects(batch.flatMap((entry) => entry.objectKeys)))
		if (failures.length) {
			break
		}
	}
	for (const group of toChunks([...tags], 100)) {
		await attempt(() => purgeEdgeCacheTagAfterDeletion(...group))
	}
	if (subjects.size) {
		await attempt(() => rebuildTopicDashboards(...subjects.values()))
	}
	if (failures.length) {
		throw failures.length === 1 ? failures[0] : new AggregateError(failures, "Account topic deletion failed")
	}
}
