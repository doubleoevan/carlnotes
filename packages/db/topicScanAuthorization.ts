import {
	ADMIN_QUOTA,
	type BillingInterval,
	isOverageBillable,
	type MonthlyBudgetCutoffKind,
	type OverageBillingAccess,
	PLANS,
	type Plan,
	userBudgetCents,
	userTopicLimit,
} from "@carlnotes/contracts/plans"
import { and, count, eq, notExists } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { isMonthlyBudgetCutoffPassed } from "./monthlyBudgetCutoffs"
import { loadBillingAccess, loadUserAccess, scansToday, toOwnedDailyTopicFilter } from "./quotas"
import { monthlySpendDollars, toSpendCents } from "./recordedSpend"
import { inspectionRepositories } from "./schema/inspections"
import { topics } from "./schema/topics"

/**
 * Whether the user has spent their monthly budget, so the proxy would reject the model calls a scan or a chat turn makes.
 */
export async function isMonthlySpendExhausted(userId: string): Promise<boolean> {
	// sum the scan, chat, and podcast episode spend against the user's one budget
	const [userAccess, monthlySpend] = await Promise.all([loadUserAccess(userId), monthlySpendDollars(userId)])
	return toSpendCents(monthlySpend) >= userBudgetCents(userAccess)
}

/**
 * Returns the user's spend status for this cutoff kind: budget, paused, or allowed.
 */
export async function loadMonthlyBudgetCutoffStatus(
	userId: string,
	kind: MonthlyBudgetCutoffKind,
): Promise<"budget" | "paused" | "allowed"> {
	// start both checks together. each reads the user's access row and the month's spend, which load once per request
	const [isSpendExhausted, isCutoffPassed] = await Promise.all([
		isMonthlySpendExhausted(userId),
		isMonthlyBudgetCutoffPassed(userId, kind),
	])

	// a spent budget comes first, then a passed cutoff
	if (isSpendExhausted) {
		return "budget"
	}
	return isCutoffPassed ? "paused" : "allowed"
}

/**
 * The plan's topic limit for this user, which a page subtracts what used from, to display how many topics they have left to add.
 */
export async function topicLimit(userId: string): Promise<number> {
	const access = await loadUserAccess(userId)
	return access.isAdmin ? ADMIN_QUOTA : userTopicLimit(access)
}

/**
 * The number of remaining topics the user may create under the topic limit, floored at zero. Admins see the unlimited marker.
 * The limit counts the topics they own, so deleting one frees up a slot.
 */
export async function topicsRemaining(userId: string, handle?: DbHandle): Promise<number> {
	// admins bypass the topic limit so they can test freely
	const access = await loadUserAccess(userId, handle)
	if (access.isAdmin) {
		return ADMIN_QUOTA
	}

	// count every topic the user owns against their plan's limit
	return Math.max(0, userTopicLimit(access) - (await ownerTopicCount(userId, handle)))
}

/**
 * How many topics the plan allows on a daily frequency, and how many slots are still free
 * Admins get unlimited topics. A topic moved off a daily frequency gives the user their slot back.
 */
export async function loadDailyTopicQuota(userId: string): Promise<{ limit: number; remainingTopics: number }> {
	// admins bypass the daily topic limit, as they do every other quota
	const [userAccess, { billingInterval }] = await Promise.all([loadUserAccess(userId), loadBillingAccess(userId)])
	if (userAccess.isAdmin) {
		return { limit: ADMIN_QUOTA, remainingTopics: ADMIN_QUOTA }
	}

	// what the plan allows at the user's billing interval, less the topics already on a daily frequency
	const limit = PLANS[userAccess.plan].dailyTopicLimit[billingInterval]
	return { limit, remainingTopics: Math.max(0, limit - (await dailyTopicCount(userId))) }
}

// the outcome of a manual-scan authorization
type ManualScanAuthorization =
	| { status: "forbidden" }
	| { status: "quota" }
	| { status: "allowed"; remainingScans: number; isOverage: boolean }

/**
 * Whether the user may run a manual scan on the topic right now.
 * An owner checks the daily limit, which a monthly web subscription with a card makes soft with extra scans billed
 * as overage.
 * Admins bypass the limit.
 */
export async function loadManualScanAuthorization(
	userId: string,
	topic: Pick<typeof topics.$inferSelect, "ownerId">,
): Promise<ManualScanAuthorization> {
	// load the user's access, today's scan count, and whether they can be billed, then authorize
	const userAccess = await loadUserAccess(userId)
	const [scansUsedToday, billingAccess] = await Promise.all([scansToday(userId), loadBillingAccess(userId)])
	return authorizeManualScan({
		isAdmin: userAccess.isAdmin,
		plan: userAccess.plan,
		isTopicOwner: topic.ownerId === userId,
		scansUsedToday,
		...billingAccess,
	})
}

// the outcome of a daily-frequency authorization. a rejection includes the limit, so the message can show the number
type DailyFrequencyAuthorization = { status: "allowed" } | { status: "quota"; limit: number }

/**
 * Whether the user may put one more topic on a daily frequency, based on their plan's daily topic limit.
 */
export async function loadDailyFrequencyAuthorization(
	userId: string,
	handle?: DbHandle,
): Promise<DailyFrequencyAuthorization> {
	const [userAccess, { billingInterval }, dailyTopicsUsed] = await Promise.all([
		loadUserAccess(userId, handle),
		loadBillingAccess(userId, handle),
		dailyTopicCount(userId, handle),
	])
	return authorizeDailyFrequency({
		isAdmin: userAccess.isAdmin,
		plan: userAccess.plan,
		billingInterval,
		dailyTopicsUsed,
	})
		? { status: "allowed" }
		: { status: "quota", limit: PLANS[userAccess.plan].dailyTopicLimit[billingInterval] }
}

/**
 * Whether one more daily-frequency topic is allowed.
 * An admin bypasses the limit. Everyone else fits under their plan's limit for their billing interval.
 */
export function authorizeDailyFrequency({
	isAdmin,
	plan,
	billingInterval,
	dailyTopicsUsed,
}: {
	isAdmin: boolean
	plan: Plan
	billingInterval: BillingInterval
	dailyTopicsUsed: number
}): boolean {
	return isAdmin || dailyTopicsUsed < PLANS[plan].dailyTopicLimit[billingInterval]
}

/**
 * Whether a manual scan is allowed, from values the caller already loaded.
 * An owner or an admin may scan. An owner checks the daily limit, which a monthly web subscription with a card makes
 * soft with extra scans billed as overage. Admins bypass the limit.
 */
export function authorizeManualScan({
	isAdmin,
	plan,
	isTopicOwner,
	scansUsedToday,
	...billingAccess
}: OverageBillingAccess & {
	isAdmin: boolean
	plan: Plan
	isTopicOwner: boolean
	scansUsedToday: number
}): ManualScanAuthorization {
	// only the owner or an admin may run a manual scan on the topic
	if (!isAdmin && !isTopicOwner) {
		return { status: "forbidden" }
	}

	// an admin bypasses the daily scan limit entirely
	if (isAdmin) {
		return { status: "allowed", remainingScans: ADMIN_QUOTA, isOverage: false }
	}

	// at or past the daily scan limit, a subscription that bills overage allows the scan as billed overage
	const dailyScanLimit = PLANS[plan].dailyScanLimit[billingAccess.billingInterval]
	if (scansUsedToday >= dailyScanLimit) {
		return isOverageBillable(billingAccess)
			? { status: "allowed", remainingScans: 0, isOverage: true }
			: { status: "quota" }
	}
	return { status: "allowed", remainingScans: dailyScanLimit - scansUsedToday - 1, isOverage: false }
}

// how many topics the user owns
async function ownerTopicCount(userId: string, handle: DbHandle = db): Promise<number> {
	const [topicCountRow] = await handle
		.select({ count: count() })
		.from(topics)
		.where(
			and(
				eq(topics.ownerId, userId),
				notExists(
					handle
						.select({ id: inspectionRepositories.topicId })
						.from(inspectionRepositories)
						.where(
							and(
								eq(inspectionRepositories.topicId, topics.id),
								eq(inspectionRepositories.usesFreePublicInspectionAllowance, true),
							),
						),
				),
			),
		)
	return topicCountRow?.count ?? 0
}

// how many topics the user has on a daily frequency
async function dailyTopicCount(userId: string, handle: DbHandle = db): Promise<number> {
	const [topicCountRow] = await handle.select({ count: count() }).from(topics).where(toOwnedDailyTopicFilter(userId))
	return topicCountRow?.count ?? 0
}
