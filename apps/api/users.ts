import { trackEvent } from "@carlnotes/server/analytics"
// closing a user account, whether an admin does it from the console or the user does it from their own account page.
// the request cancels what can spend money and signs the account out, and the account close's workflow deletes the rest

import {
	ACCOUNT_CLOSE_TASK_QUEUE,
	ACCOUNT_CLOSE_WORKFLOW,
	type AccountCloseInput,
	toAccountCloseWorkflowId,
} from "@carlnotes/contracts/accountCloseWork"
import { inviteAccessPayload, notificationsEmailPayload } from "@carlnotes/contracts/payloads"
import { type DbTransaction, db } from "@carlnotes/db"
import {
	clearAccountClosing,
	clearAccountPages,
	deleteAccountCredentials,
	markAccountClosing,
} from "@carlnotes/db/accountClosing"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { refreshSessionUser, revokeUserSessions } from "@carlnotes/db/sessions"
import { deleteLiteLLMKey } from "@carlnotes/models/litellmProxy"
import { startWorkflowOnce } from "@carlnotes/pipeline/temporalClient"
import { reportError } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { and, asc, count, eq, gt, inArray, ne, sql } from "drizzle-orm"
import { Hono } from "hono"
import { revokeAppleTokens } from "./appleProvider"
import { loadAppleProviderOptions } from "./auth"
import { toAllowedUserId } from "./authorization"
import { cancelUserSubscription } from "./billing"
import { type AnalyticsProperties, type AppEnv, currentUser, toAnalyticsProperties } from "./currentUser"
import { deleteRevenueCatCustomer } from "./storeBilling"
import {
	deleteTeamRows,
	drainReservedTeams,
	purgeDeletedTeamsAtEdge,
	reserveLargeTeamDeletion,
} from "./team/deleteTeam"
import { lockTeamTopics } from "./team/members"

// the error that both close routes send with a 503 while Redis is unreachable
const ACCOUNT_CLOSE_UNAVAILABLE_TEXT = "closing an account is unavailable for a moment. try again"

/**
 * Saves whether a user gets the notifications email, on their row and in their sessions.
 */
export async function saveNotificationsEmailSwitch(
	userId: string,
	isNotificationsEmailEnabled: boolean,
): Promise<void> {
	// update the email switch only when its value changes
	const notificationUpdateResult = await db
		.update(users)
		.set({ isNotificationsEmailEnabled: isNotificationsEmailEnabled })
		.where(and(ne(users.isNotificationsEmailEnabled, isNotificationsEmailEnabled), eq(users.id, userId)))

	// record the change before refreshing the session
	if (notificationUpdateResult.rowCount) {
		trackEvent("notifications_email_changed", userId, { entryPoint: "api", isEnabled: isNotificationsEmailEnabled })
	}
	await refreshSessionUser(userId)
}

// Settle a closing account's solo teams in one page at a time.
const TEAM_CLOSE_BATCH_SIZE = 500
async function setNewTeamLeaders(userId: string): Promise<void> {
	let afterTeamId: string | undefined
	for (;;) {
		// Settle a whole page before advancing. Failed pages remain eligible on retry.
		const page = await db.transaction((transaction) => settleTeamPage(transaction, userId, afterTeamId))
		const { deletedTeamIds, needsDrain, teamIds } = page
		if (needsDrain) {
			await drainReservedTeams(userId, deletedTeamIds)
		}

		// Purge each committed page before a failure on a later page can interrupt the close.
		if (deletedTeamIds.length) {
			await purgeDeletedTeamsAtEdge(deletedTeamIds)
		}
		// Advance even if another request already removed some teams.
		if (teamIds.length < TEAM_CLOSE_BATCH_SIZE) {
			return
		}
		afterTeamId = teamIds.at(-1)
	}
}

// Select only sole leaders. Serialize with joins, image uploads and other handovers.
async function settleTeamPage(transaction: DbTransaction, userId: string, afterTeamId?: string) {
	const leaderTeamIds = transaction
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.role, "leader"), eq(teamMembers.isActive, true)))
	const after = afterTeamId ? gt(teamMembers.teamId, afterTeamId) : undefined
	// Keep the ids in SQL until the page has been limited.
	const soleLeaderTeams = await transaction
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(
			and(
				inArray(teamMembers.teamId, leaderTeamIds),
				after,
				eq(teamMembers.role, "leader"),
				eq(teamMembers.isActive, true),
			),
		)
		// Count active leaders across all members of each team.
		.groupBy(teamMembers.teamId)
		.having(eq(count(), 1))
		.orderBy(teamMembers.teamId)
		.limit(TEAM_CLOSE_BATCH_SIZE)
	// Lock teams by id before looking for a remaining member.
	const teamIds = soleLeaderTeams.map((row) => row.teamId)
	if (!teamIds.length) {
		return { teamIds, deletedTeamIds: [], needsDrain: false }
	}
	await lockTeamTopics(transaction, teamIds)
	// A team deleted since selection cannot move the original page boundary.
	const locked = await transaction
		.select({ id: teams.id })
		.from(teams)
		.where(inArray(teams.id, teamIds))
		.orderBy(teams.id)
		.for("update")
	// Skip teams that no longer exist.
	const lockedTeamIds = locked.map((row) => row.id)
	if (!lockedTeamIds.length) {
		return { teamIds, deletedTeamIds: [], needsDrain: false }
	}

	// Prefer an existing co-leader who joined during the locking read, then the oldest active member.
	const otherMembers = and(
		inArray(teamMembers.teamId, lockedTeamIds),
		eq(teamMembers.isActive, true),
		ne(teamMembers.userId, userId),
	)
	// Break ties using the account id.
	const successors = transaction
		.selectDistinctOn([teamMembers.teamId], { teamId: teamMembers.teamId, userId: teamMembers.userId })
		.from(teamMembers)
		.where(otherMembers)
		// Match the established handover order.
		.orderBy(
			teamMembers.teamId,
			sql`(${teamMembers.role}='leader') desc`,
			asc(teamMembers.createdAt),
			teamMembers.userId,
		)
	// Promote the selected members before identifying empty teams.
	const promoted = await transaction
		.update(teamMembers)
		.set({ role: "leader" })
		.where(and(eq(teamMembers.isActive, true), sql`(${teamMembers.teamId},${teamMembers.userId}) in ${successors}`))
		.returning({ teamId: teamMembers.teamId })
	const survivingTeamIds = new Set(promoted.map((row) => row.teamId))
	// Delete only teams that had no candidate.
	const deletedTeamIds = lockedTeamIds.filter((id) => !survivingTeamIds.has(id))
	if (!deletedTeamIds.length) {
		return { teamIds, deletedTeamIds, needsDrain: false }
	}

	// Refuse deletion if a successor disappeared mid-promotion but someone else remains.
	const [remaining] = await transaction
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(otherMembers, inArray(teamMembers.teamId, deletedTeamIds)))
		.limit(1)
	if (remaining) {
		throw new Error("Team membership changed during account closure")
	}
	// Drain unusually large rooms separately. Ordinary pages commit their files, rows and pending keys together.
	const needsDrain = await reserveLargeTeamDeletion(transaction, deletedTeamIds)
	if (!needsDrain) {
		await deleteTeamRows(transaction, userId, deletedTeamIds)
	}
	return { teamIds, deletedTeamIds, needsDrain }
}

/**
 * Starts closing an account, or returns "missing" if there is no such user. Returns "unavailable" with nothing changed
 * if a configured Redis is unreachable at the first sign-out. The account is marked as closing, so no credential works,
 * then whatever can still spend money is canceled before anything is deleted. Its teams are settled, it is signed out
 * everywhere, and the account close's workflow deletes its topics and its row. A step that fails clears the mark, so the
 * user can sign in and close the account again. One start of an account's close runs at a time, and a close requested
 * while one runs starts nothing. A close of an account already closing runs every step again.
 */
export async function startAccountClose(
	actingUserId: string,
	targetUserId: string,
	analyticsProperties: AnalyticsProperties,
): Promise<"started" | "missing" | "unavailable"> {
	// sign the account out of Redis before anything else and stop if a configured Redis is unreachable
	const isUserSessionsRevoked = await revokeUserSessions(targetUserId)
	if (!isUserSessionsRevoked && Bun.env.REDIS_URL) {
		return "unavailable"
	}

	// run the start under the account's lease. a close requested while another start runs starts nothing
	const startResult = await runWithJobLease({
		jobName: `account-close:${targetUserId}`,
		runTask: () => runAccountCloseStart(actingUserId, targetUserId, analyticsProperties),
	})
	return startResult ?? "started"
}

// mark the account as closing, cancel its services, settle its teams, sign it out, and start the account close's
// workflow. an account an earlier start marked runs every step again, because that start may have stopped partway and
// each step cancels or deletes nothing twice
async function runAccountCloseStart(
	actingUserId: string,
	targetUserId: string,
	analyticsProperties: AnalyticsProperties,
): Promise<"started" | "missing"> {
	// the account, or "missing" if it is gone
	const [user] = await db
		.select({ id: users.id, litellmVirtualKey: users.litellmVirtualKey, closingAt: users.closingAt })
		.from(users)
		.where(eq(users.id, targetUserId))
	if (!user) {
		return "missing"
	}

	// the workflow's input
	const accountCloseInput: AccountCloseInput = {
		userId: targetUserId,
		actingUserId,
		deletedLiteLLMVirtualKey: user.litellmVirtualKey,
		analyticsProperties,
	}

	// mark the account as closing first, so no session or credential works while its services are canceled
	const isMarkedByEarlierStart = user.closingAt !== null
	if (!isMarkedByEarlierStart) {
		await markAccountClosing(targetUserId)
	}
	try {
		// cancel what can still spend money while the account is whole, then the account's other providers
		await cancelAccountServices({ userId: targetUserId, litellmVirtualKey: user.litellmVirtualKey })

		// settle a team this user leads alone before the row is deleted, so the deletion is never held up, then sign the
		// account out everywhere
		await setNewTeamLeaders(targetUserId)
		await signOutClosingAccount(targetUserId)

		// start the workflow that deletes the topics and the row
		await startAccountCloseWorkflow(accountCloseInput)
	} catch (error) {
		// a failed first start clears its mark. an earlier start's workflow may be running, so its mark stays
		if (!isMarkedByEarlierStart) {
			await clearAccountClosing(targetUserId)
		}
		throw error
	}
	return "started"
}

// the account to cancel the services of, and its LiteLLM key
type CancelAccountServicesOptions = { userId: string; litellmVirtualKey: string | null }

// cancel the two things that can still spend money, then revoke the account's Sign in with Apple tokens and delete its
// RevenueCat customer while its rows still name them
async function cancelAccountServices({ userId, litellmVirtualKey }: CancelAccountServicesOptions): Promise<void> {
	// the subscription and the LiteLLM key. a failure of either stops the close with the account whole
	await cancelUserSubscription(userId)
	if (litellmVirtualKey) {
		await deleteLiteLLMKey(litellmVirtualKey)
	}

	// a failed Apple revoke or RevenueCat delete is reported, and the close goes on
	await revokeAppleTokens(await loadAppleProviderOptions(), userId).catch((error: unknown) => {
		reportError(error, "auth", { userId })
	})
	await deleteRevenueCatCustomer(userId).catch((error: unknown) => {
		reportError(error, "api-route", { userId })
	})
}

// sign a closing account out everywhere: Redis's session copies, then every credential it holds in Postgres, which a
// session read falls back to and a bearer token or API key authenticates with. then clear its pages, so they read as
// missing at once
async function signOutClosingAccount(userId: string): Promise<void> {
	// sign out of Redis again, for a session cached since the first sign-out. the steps before cannot run twice, so a
	// failed sign-out is reported and the close goes on
	const isUserSessionsRevoked = await revokeUserSessions(userId)
	if (!isUserSessionsRevoked && Bun.env.REDIS_URL) {
		reportError(new Error("could not sign a closing account out of redis"), "api-route", { userId })
	}

	// delete the credentials, then the pages' copies
	await deleteAccountCredentials(userId)
	await clearAccountPages(userId)
}

// start the account close's workflow under the account's id, which a second close joins. a failed close may start again
function startAccountCloseWorkflow(accountCloseInput: AccountCloseInput): Promise<void> {
	return startWorkflowOnce({
		workflow: ACCOUNT_CLOSE_WORKFLOW,
		taskQueue: ACCOUNT_CLOSE_TASK_QUEUE,
		workflowId: toAccountCloseWorkflowId(accountCloseInput.userId),
		args: [accountCloseInput],
		workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
	})
}

// closing an account: an admin closing someone else's, and a user closing their own. each responds 202 once the
// account close's workflow has started
export const usersRoute = new Hono<AppEnv>()
	.delete("/admin/users/:id", async (context) => {
		// closing someone else's account is admin only
		const userId = await toAllowedUserId(context, "admin:deleteUser")
		if (typeof userId !== "string") {
			return userId
		}
		// an admin closes their own account from their account page. the admin console never deletes the current user
		if (context.req.param("id") === userId) {
			return context.json({ error: "close your own account from the account page" }, 409)
		}
		// start the close or send a 503 if a configured Redis is unreachable
		const startAccountCloseResult = await startAccountClose(
			userId,
			context.req.param("id"),
			toAnalyticsProperties(context),
		)
		if (startAccountCloseResult === "unavailable") {
			return context.json({ error: ACCOUNT_CLOSE_UNAVAILABLE_TEXT }, 503)
		}

		// accept a close that started, and reject a user who is gone
		return startAccountCloseResult === "started"
			? context.json({ ok: true }, 202)
			: context.json({ error: "not found" }, 404)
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
		// start closing the user's own account or send a 503 if a configured Redis is unreachable.
		// an account already gone counts as closed
		const startAccountCloseResult = await startAccountClose(userId, userId, toAnalyticsProperties(context))
		if (startAccountCloseResult === "unavailable") {
			return context.json({ error: ACCOUNT_CLOSE_UNAVAILABLE_TEXT }, 503)
		}
		return context.json({ ok: true }, 202)
	})
