import { and, eq, inArray, sql } from "drizzle-orm"
import { db } from "./index"
import { cacheJson } from "./redis"
import { badgeVersions } from "./schema/notes"
import { teamMembers } from "./schema/teams"

type BadgeKind = "noteBadgePage" | "topicInvitePage" | "openReports" | "chatMentions" | "transferNotices"
const BADGE_CACHE_TTL_MS = 5 * 60_000

/** Read the committed versions for the account, shared pages and every active Team in one statement. */
export async function readBadgeVersion(userId: string, includeReports = false): Promise<string> {
	// choose the relevant version scopes
	const scopes = ["shared", `user:${userId}`]
	if (includeReports) {
		scopes.push("reports")
	}
	// Probe the version table for this reader's active Teams only.
	const teamVersions = db
		.select({ scope: badgeVersions.scope, version: badgeVersions.version })
		.from(teamMembers)
		.innerJoin(badgeVersions, eq(badgeVersions.scope, sql`'team:' || ${teamMembers.teamId}`))
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))

	// Keep the Redis key bounded even for membership in many Teams.
	const rows = await db.select().from(badgeVersions).where(inArray(badgeVersions.scope, scopes)).unionAll(teamVersions)
	const ordered = rows.sort((a, b) => a.scope.localeCompare(b.scope))
	return Bun.SHA256.hash(JSON.stringify(ordered), "hex")
}

/** Legacy routes read the same version independently. The combined poll shares it across all badge reads. */
export async function readBadgeCache<T>(
	kind: BadgeKind,
	userId: string,
	load: () => Promise<T>,
	version?: string,
	expiresAt?: (value: T) => number | null,
): Promise<T> {
	const current = version ?? (await readBadgeVersion(userId))
	return cacheJson({
		key: JSON.stringify(["badges-v2", kind, userId, current]),
		ttlMs: expiresAt
			? (value) => Math.min(BADGE_CACHE_TTL_MS, (expiresAt(value) ?? Infinity) - Date.now())
			: BADGE_CACHE_TTL_MS,
		load,
	})
}
