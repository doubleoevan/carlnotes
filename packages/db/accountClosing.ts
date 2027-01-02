// the closing mark on a user's row, which stops the account from signing in or authenticating while its close runs
// the credentials that a close deletes, the reports that it leaves to the Topics' owners, and the pages that it clears

import { toUserAvatarCacheTag } from "@carlnotes/server/edgePurge"
import { and, eq, isNotNull, isNull, ne, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { clearPages } from "./clearPages"
import { toPersonalDashboardSubjects } from "./dashboardSnapshotRows"
import { type DbHandle, db } from "./index"
import { inspections } from "./schema/inspections"
import { aiAgentApiKeys } from "./schema/personalSources"
import { podcastEpisodes, podcastFeedTokens } from "./schema/podcast"
import { topics } from "./schema/topics"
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
 * Keeps the Inspections and podcast episodes that a closing account paid for on the Topics of other owners. The account
 * belongs to a former owner, or to somebody who started an Inspection there. The Topic's owner becomes the billed user
 * and the platform pays, so no sum of the owner changes. A running Inspection goes on.
 */
export async function keepReportsOnOtherOwnersTopics(userId: string, handle: DbHandle): Promise<void> {
	// make the Topic's owner the billed user of each podcast episode
	await handle
		.update(podcastEpisodes)
		.set({ billedUserId: sql`${topics.ownerId}`, updatedAt: sql`${podcastEpisodes.updatedAt}` })
		.from(topics)
		.where(
			and(eq(topics.id, podcastEpisodes.topicId), eq(podcastEpisodes.billedUserId, userId), ne(topics.ownerId, userId)),
		)

	// do the same for the Inspections, and make the platform their payer. a podcast episode has its Inspection's payer
	await handle
		.update(inspections)
		.set({
			billedUserId: sql`${topics.ownerId}`,
			isPlatformSponsored: true,
			inspectionPayer: "platform",
			updatedAt: sql`${inspections.updatedAt}`,
		})
		.from(topics)
		.where(and(eq(topics.id, inspections.topicId), eq(inspections.billedUserId, userId), ne(topics.ownerId, userId)))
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
