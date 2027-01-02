// the limits and weights behind reactions and comments: an account's daily writes, and how much each account's
// reaction counts toward a Finding's reaction signal
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { inArray } from "drizzle-orm"
import { db } from "./index"
import { loadAcceptedInviteShares, toAccountSignalWeight } from "./inviteLimits"
import { countRateLimitHit } from "./redisRateLimits"
import { users } from "./schema/users"

// Limit both the account read and the invitation totals for each set of authors.
const AUTHOR_BATCH_SIZE = 500

// how many reactions an account may save and how many comments it may post in a day, far above what a person does.
// the limits do not vary with the account's age or plan
const DAILY_SOCIAL_WRITE_LIMIT = 200

// what a daily write limit counts
export type SocialWriteKind = "reaction" | "comment" | "topicPost"

/**
 * Counts one save or post against the user's UTC day and returns whether it is within the daily limit. The count
 * lives in Redis, so a deleted reaction or comment still counts.
 */
export function countSocialWriteToday(userId: string, socialWriteKind: SocialWriteKind): Promise<boolean> {
	return countRateLimitHit({
		key: `social-${socialWriteKind}:${toUtcDay(new Date())}:${userId}`,
		rateLimitWindowMs: DAY_MS,
		limit: DAILY_SOCIAL_WRITE_LIMIT,
	})
}

/**
 * Returns each user's account signal weight, from their account age and their accepted share of invitations. A user
 * with no row has no entry.
 */
export async function loadAccountSignalWeights(userIds: string[]): Promise<Map<string, number>> {
	if (userIds.length === 0) {
		return new Map()
	}

	// Weigh each author once, using the same account age cutoff across batches.
	const weights = new Map<string, number>()
	const now = Date.now()
	const authorIds = [...new Set(userIds)]
	for (let start = 0; start < authorIds.length; start += AUTHOR_BATCH_SIZE) {
		// Read ages and invitation totals together for this batch.
		const batchIds = authorIds.slice(start, start + AUTHOR_BATCH_SIZE)
		const [accounts, acceptedShares] = await Promise.all([
			db.select({ id: users.id, createdAt: users.createdAt }).from(users).where(inArray(users.id, batchIds)),
			loadAcceptedInviteShares(batchIds),
		])

		// Leave missing accounts out of the result.
		for (const { id, createdAt } of accounts) {
			const accountAgeDays = (now - createdAt.getTime()) / DAY_MS
			weights.set(id, toAccountSignalWeight({ accountAgeDays, acceptedShare: acceptedShares.get(id) ?? null }))
		}
	}
	return weights
}
