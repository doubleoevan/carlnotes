import { inArray } from "drizzle-orm"
import { db } from "./index"
import { cacheJson } from "./redis"
import { badgeVersions } from "./schema/notes"

type BadgeKind = "noteBadges" | "topicInvites" | "openReports" | "chatMentions" | "transferNotices"
const BADGE_CACHE_TTL_MS = 5 * 60_000

/** One indexed read selects the account and shared generations committed with the changes to its badges. */
export async function readBadgeVersion(userId: string, includeReports = false): Promise<string> {
	// choose the relevant version scopes
	const scopes = ["shared", `user:${userId}`]
	if (includeReports) {
		scopes.push("reports")
	}
	// combine their versions in a stable order
	const rows = await db.select().from(badgeVersions).where(inArray(badgeVersions.scope, scopes))
	return rows
		.sort((a, b) => a.scope.localeCompare(b.scope))
		.map((row) => row.version)
		.join("/")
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
