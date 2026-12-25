// the monthly budget cutoffs: whether a user's spend, or each of many users', has passed one, the account page's list
// of them, and the cost of the daily scans left this month that sets the daily scans cutoff

import type { Frequency } from "@carlnotes/contracts/enums"
import {
	type MonthlyBudgetCutoff,
	type MonthlyBudgetCutoffKind,
	SCAN_COST_CENTS,
	toMeanCostCents,
	toMonthlyBudgetCutoffs,
	userBudgetCents,
} from "@carlnotes/contracts/plans"
import { DAY_MS, isUtcWeekend } from "@carlnotes/contracts/time"
import { and, desc, eq, type SQL, sql } from "drizzle-orm"
import { loadDailyTopicsForOwners, loadDailyTopicsWithinLimit } from "./dailyTopicLimits"
import { db } from "./index"
import { loadScheduledInspectionCentsLeft } from "./inspectionEstimates"
import { loadUserAccess, loadUserAccessByUserId, startOfUtcDay, startOfUtcMonth } from "./quotas"
import { monthlySpendDollars, toSpendByUserQuery, toSpendCents } from "./recordedSpend"
import { scans } from "./schema/scans"

// how many of the user's latest succeeded scans that were not manual the daily scans cutoff averages the cost of
const MEAN_SCAN_COST_SCAN_COUNT = 20

/**
 * Whether the user's monthly spend has reached the cutoff where their plan stops this kind of spend. A user with no such
 * cutoff, such as an admin with no budget override, never reaches one.
 */
export async function isMonthlyBudgetCutoffPassed(userId: string, kind: MonthlyBudgetCutoffKind): Promise<boolean> {
	// only the daily scans cutoff needs the cost of the daily scans left this month, and only the manual Inspections
	// cutoff needs the cost of the scheduled Inspections left
	const [userAccess, monthlySpend, dailyScanCentsLeft, scheduledInspectionCentsLeft] = await Promise.all([
		loadUserAccess(userId),
		monthlySpendDollars(userId),
		kind === "dailyScans" ? loadDailyScanCentsLeft(userId) : 0,
		kind === "manualInspections" ? loadScheduledInspectionCentsLeft(userId) : 0,
	])

	// compare the month's spend with the cutoff's share of the user's budget
	return isSpendPastCutoff({
		cutoffKind: kind,
		userAccess,
		dailyScanCentsLeft,
		scheduledInspectionCentsLeft,
		spendCents: toSpendCents(monthlySpend),
	})
}

/**
 * Returns whether each user's monthly spend has reached the daily scans cutoff, past which a daily Topic scans weekly.
 * It reads every user's access, spend, daily Topics, and recent scan costs together.
 */
export async function loadDailyScansCutoffPassedByUserId(userIds: string[]): Promise<Map<string, boolean>> {
	// each read covers every user
	const now = new Date()
	const spendByUserQuery = toSpendByUserQuery(startOfUtcMonth(now), userIds)
	const [userAccessByUserId, spendRows, dailyTopicsByUserId, scanCostRows] = await Promise.all([
		loadUserAccessByUserId(userIds),
		db.select({ userId: spendByUserQuery.userId, totalCents: spendByUserQuery.totalCents }).from(spendByUserQuery),
		loadDailyTopicsForOwners(userIds),
		loadRecentScanCostRows(userIds),
	])
	const spendCentsByUserId = new Map(spendRows.map((spendRow) => [spendRow.userId, Number(spendRow.totalCents)]))
	const scanCostRowsByUserId = Map.groupBy(scanCostRows, (scanCostRow) => scanCostRow.userId)

	// each user's cutoff from their own spend, Topics, and scan costs
	return new Map(
		[...userAccessByUserId].map(([userId, userAccess]) => {
			const recentScanCostDollars = (scanCostRowsByUserId.get(userId) ?? []).map(({ cost }) => Number(cost))
			const dailyScanCentsLeft = toDailyTopicScanCentsLeft({
				dailyTopics: dailyTopicsByUserId.get(userId) ?? [],
				recentScanCostDollars,
				now,
			})
			return [
				userId,
				isSpendPastCutoff({
					cutoffKind: "dailyScans",
					userAccess,
					dailyScanCentsLeft,
					// the scheduled Inspections left move only the manual Inspections cutoff
					scheduledInspectionCentsLeft: 0,
					spendCents: spendCentsByUserId.get(userId) ?? 0,
				}),
			]
		}),
	)
}

// the costs of each user's latest succeeded scans that were not manual, newest first, through the owner's index
function loadRecentScanCostRows(userIds: string[]): Promise<{ userId: string; cost: string }[]> {
	const recentScans = db
		.select({ cost: scans.cost, startedAt: scans.startedAt })
		.from(scans)
		.where(and(sql`${scans.ownerId} = scan_owners.user_id`, eq(scans.isManual, false), eq(scans.status, "succeeded")))
		.orderBy(desc(scans.startedAt))
		.limit(MEAN_SCAN_COST_SCAN_COUNT)
		.as("recent_scans")

	// read each user's own scans through a lateral join
	return db
		.select({ userId: sql<string>`scan_owners.user_id`, cost: sql<string>`${recentScans.cost}` })
		.from(sql`unnest(${sql.param(userIds)}::text[]) as scan_owners(user_id)`)
		.crossJoinLateral(recentScans)
		.orderBy(desc(recentScans.startedAt))
}

// a user's access, spend, and the costs left this month that set a cutoff
type IsSpendPastCutoffOptions = Parameters<typeof toMonthlyBudgetCutoffs>[0] & {
	cutoffKind: MonthlyBudgetCutoffKind
	spendCents: number
}

// whether a month's spend has reached the cutoff's share of the user's budget. a plan without the cutoff never does
function isSpendPastCutoff({ cutoffKind, spendCents, ...cutoffOptions }: IsSpendPastCutoffOptions): boolean {
	const monthlyBudgetCutoff = toMonthlyBudgetCutoffs(cutoffOptions).find((cutoff) => cutoff.kind === cutoffKind)
	return (
		monthlyBudgetCutoff !== undefined &&
		spendCents >= monthlyBudgetCutoff.budgetShare * userBudgetCents(cutoffOptions.userAccess)
	)
}

/**
 * Returns the user's monthly budget cutoffs, lowest share first.
 */
export async function loadMonthlyBudgetCutoffs(userId: string): Promise<MonthlyBudgetCutoff[]> {
	const [userAccess, dailyScanCentsLeft, scheduledInspectionCentsLeft] = await Promise.all([
		loadUserAccess(userId),
		loadDailyScanCentsLeft(userId),
		loadScheduledInspectionCentsLeft(userId),
	])
	return toMonthlyBudgetCutoffs({ userAccess, dailyScanCentsLeft, scheduledInspectionCentsLeft })
}

// the cost of the user's daily scans from now to the end of the month, at the mean cost of their latest scans that
// were not manual
async function loadDailyScanCentsLeft(userId: string): Promise<number> {
	const [dailyTopics, recentScanCostDollars] = await Promise.all([
		loadDailyTopicsWithinLimit(userId),
		loadRecentScanCostDollars({
			scanFilter: and(eq(scans.ownerId, userId), eq(scans.isManual, false)),
			scanCount: MEAN_SCAN_COST_SCAN_COUNT,
		}),
	])

	return toDailyTopicScanCentsLeft({ dailyTopics, recentScanCostDollars, now: new Date() })
}

// the cost of the daily Topics' scans left this month. a weekdays Topic scans only on weekdays, and every other one
// each day
function toDailyTopicScanCentsLeft({
	dailyTopics,
	...costOptions
}: {
	dailyTopics: { frequency: Frequency }[]
	recentScanCostDollars: number[]
	now: Date
}): number {
	const weekdaysTopicCount = dailyTopics.filter((dailyTopic) => dailyTopic.frequency === "weekdays").length
	return toDailyScanCentsLeft({
		dailyTopicCount: dailyTopics.length - weekdaysTopicCount,
		weekdaysTopicCount,
		...costOptions,
	})
}

/**
 * Returns the cost in dollars of the newest succeeded scans that match the filter, newest first.
 */
export async function loadRecentScanCostDollars({
	scanFilter,
	scanCount,
}: {
	scanFilter: SQL | undefined
	scanCount: number
}): Promise<number[]> {
	// load the newest succeeded scans, and read each stored cost as a number
	const recentScanRows = await db
		.select({ cost: scans.cost })
		.from(scans)
		.where(and(scanFilter, eq(scans.status, "succeeded")))
		.orderBy(desc(scans.startedAt))
		.limit(scanCount)
	return recentScanRows.map((scanRow) => Number(scanRow.cost))
}

/**
 * Returns the cost in cents of the daily scans left this month, for each daily Topic every day and each weekdays Topic
 * every weekday, at the mean recent scan cost or SCAN_COST_CENTS without one.
 */
export function toDailyScanCentsLeft({
	dailyTopicCount,
	weekdaysTopicCount,
	recentScanCostDollars,
	now,
}: {
	dailyTopicCount: number
	weekdaysTopicCount: number
	recentScanCostDollars: number[]
	now: Date
}): number {
	// the mean scan cost, and the days and weekdays until the month that resets the budget
	const meanScanCents = toMeanCostCents(recentScanCostDollars) ?? SCAN_COST_CENTS
	const nextMonthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
	const daysLeft = (nextMonthStartMs - now.getTime()) / DAY_MS
	const weekdaysLeft = toWeekdaysLeft(now, nextMonthStartMs)
	return (dailyTopicCount * daysLeft + weekdaysTopicCount * weekdaysLeft) * meanScanCents
}

// the weekday time from now until the end, in days, with the rest of today if today is a weekday
function toWeekdaysLeft(now: Date, endMs: number): number {
	let weekdaysLeft = 0
	for (let dayStartMs = startOfUtcDay(now).getTime(); dayStartMs < endMs; dayStartMs += DAY_MS) {
		// a weekend day adds nothing, and a weekday adds the part of it still ahead
		if (isUtcWeekend(new Date(dayStartMs))) {
			continue
		}
		weekdaysLeft += (Math.min(dayStartMs + DAY_MS, endMs) - Math.max(dayStartMs, now.getTime())) / DAY_MS
	}
	return weekdaysLeft
}
