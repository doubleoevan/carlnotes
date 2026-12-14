// the closing mark on a user's row, which keeps a closing account from signing in or authenticating while its close
// runs, the credentials a close deletes, and the pages it clears

import { toUserAvatarCacheTag } from "@carlnotes/server/edgePurge"
import { and, eq, isNotNull, isNull, type SQL } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { clearPages } from "./clearPages"
import { toPersonalDashboardSubjects } from "./dashboardSnapshotRows"
import { db } from "./index"
import { aiAgentApiKeys } from "./schema/personalSources"
import { podcastFeedTokens } from "./schema/podcast"
import { oauthAccessTokens, oauthRefreshTokens, sessions, users } from "./schema/users"

/**
 * Marks the user's account as closing, so no new session starts for it and no credential of it authenticates.
 */
export async function markAccountClosing(userId: string): Promise<void> {
	await db.update(users).set({ closingAt: new Date() }).where(eq(users.id, userId))
}

/**
 * Clears the closing mark of an account whose close stopped, so the user can sign in and close it again.
 */
export async function clearAccountClosing(userId: string): Promise<void> {
	await db.update(users).set({ closingAt: null }).where(eq(users.id, userId))
}

/**
 * Returns the filter of the user rows whose account is not closing, on the users table or an alias of it.
 */
export function toOpenAccountFilter(userColumns: { closingAt: AnyPgColumn } = users): SQL {
	return isNull(userColumns.closingAt)
}

/**
 * Returns whether the user's account is closing.
 */
export async function isAccountClosing(userId: string): Promise<boolean> {
	const [closingUserRow] = await db
		.select({ id: users.id })
		.from(users)
		.where(and(eq(users.id, userId), isNotNull(users.closingAt)))
	return closingUserRow !== undefined
}

/**
 * Deletes every credential a closing account holds in Postgres: its sessions, its AI Agent API keys, its OAuth access
 * and refresh tokens, and its podcast feed tokens.
 */
export async function deleteAccountCredentials(userId: string): Promise<void> {
	await Promise.all([
		db.delete(sessions).where(eq(sessions.userId, userId)),
		db.delete(aiAgentApiKeys).where(eq(aiAgentApiKeys.userId, userId)),
		db.delete(oauthAccessTokens).where(eq(oauthAccessTokens.userId, userId)),
		db.delete(oauthRefreshTokens).where(eq(oauthRefreshTokens.userId, userId)),
		db.delete(podcastFeedTokens).where(eq(podcastFeedTokens.userId, userId)),
	])
}

/**
 * Clears a closing or closed account's profile and its Topic and Podcast Dashboards, with its avatar at the edge.
 */
export function clearAccountPages(userId: string): Promise<void> {
	return clearPages({
		profileUserIds: [userId],
		dashboardSubjects: toPersonalDashboardSubjects(userId),
		extraCacheTags: [toUserAvatarCacheTag(userId)],
	})
}
