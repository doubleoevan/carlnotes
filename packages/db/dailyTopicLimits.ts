// the daily Topics within each owner's plan limit, and the scans each owner has left today, for one owner or a page of them
import { dailyFrequencies, isDailyFrequency } from "@carlnotes/contracts/enums"
import { ADMIN_QUOTA, PLANS } from "@carlnotes/contracts/plans"
import { and, count, eq, gte, inArray, isNull, ne, type SQL } from "drizzle-orm"
import { db } from "./index"
import { startOfUtcDay, toUserAccess, userAccessColumns } from "./quotas"
import { billingSubscriptions } from "./schema/billing"
import { scans } from "./schema/scans"
import { topics } from "./schema/topics"
import { users } from "./schema/users"
import { scanTopicFilter } from "./topicKindFilters"

// a Topic on a daily or weekdays frequency. an inspection Topic is never scanned, so its frequency does not count
const isDailyTopic = and(inArray(topics.frequency, [...dailyFrequencies]), scanTopicFilter)

/**
 * Returns the ids of the user's Topics that their plan runs on a daily frequency, oldest first. A user whose daily
 * Topics outgrew their limit by downgrading, or by having them before the limit existed, keeps the topics they have
 * held longest, and the rest fall out of the daily schedule. An admin keeps all their topics.
 */
export async function dailyTopicIdsWithinLimit(userId: string): Promise<Set<string>> {
	const dailyTopics = await loadDailyTopicsWithinLimit(userId)
	return new Set(dailyTopics.map((dailyTopic) => dailyTopic.id))
}

/**
 * Returns whether the owner's daily topic limit still runs this Topic. A Topic on any frequency but daily or weekdays
 * draws on no daily allowance.
 */
export function isWithinDailyTopicLimit(
	topic: { id: string; frequency: string },
	ownerDailyTopicIds: Set<string> | undefined,
): boolean {
	return !isDailyFrequency(topic.frequency) || Boolean(ownerDailyTopicIds?.has(topic.id))
}

/**
 * Returns the filter for the Topics a user owns on a daily or weekdays frequency that the daily topic limit counts. An
 * inspection Topic is never scanned, so its frequency takes no slot.
 */
export function toOwnedDailyTopicFilter(userId: string): SQL | undefined {
	return and(eq(topics.ownerId, userId), isDailyTopic)
}

/**
 * Returns the user's daily and weekdays Topics within the plan's daily topic limit, oldest first, each with its
 * frequency.
 */
export async function loadDailyTopicsWithinLimit(userId: string): Promise<DailyTopic[]> {
	return (await loadDailyTopicsForOwners([userId])).get(userId) ?? []
}

// read each owner's daily limits in one join. an owner without a subscription is billed monthly
async function loadDailyOwnerLimits(
	ownerIds: string[],
): Promise<Map<string, { topicLimit: number; scanLimit: number; isAdmin: boolean }>> {
	// load owner plans and billing details
	const ownerRows = await db
		.select({ id: users.id, ...userAccessColumns, billingInterval: billingSubscriptions.billingInterval })
		.from(users)
		.leftJoin(billingSubscriptions, eq(billingSubscriptions.userId, users.id))
		.where(inArray(users.id, ownerIds))
	// index the requested owners
	const ownerRowById = new Map(ownerRows.map((ownerRow) => [ownerRow.id, ownerRow]))
	return new Map(
		ownerIds.map((ownerId) => {
			// derive access and the billing interval
			const ownerRow = ownerRowById.get(ownerId)
			const { isAdmin, plan } = toUserAccess(ownerRow)
			const billingInterval = ownerRow?.billingInterval ?? "monthly"
			return [
				ownerId,
				{
					topicLimit: isAdmin ? Infinity : PLANS[plan].dailyTopicLimit[billingInterval],
					scanLimit: isAdmin ? ADMIN_QUOTA : PLANS[plan].dailyScanLimit[billingInterval],
					isAdmin,
				},
			]
		}),
	)
}

/**
 * Returns the ids of each owner's daily Topics within their plan's daily topic limit.
 */
export async function loadDailyTopicIdsForOwners(ownerIds: string[]): Promise<Map<string, Set<string>>> {
	const dailyTopicsByOwner = await loadDailyTopicsForOwners(ownerIds)
	return new Map(
		[...dailyTopicsByOwner].map(([ownerId, dailyTopics]) => [ownerId, new Set(dailyTopics.map(({ id }) => id))]),
	)
}

// a daily or weekdays Topic within its owner's daily topic limit
type DailyTopic = Pick<typeof topics.$inferSelect, "id" | "frequency">

/**
 * Returns each owner's daily and weekdays Topics within their plan's daily topic limit, oldest first, read for every
 * owner at once.
 */
export async function loadDailyTopicsForOwners(ownerIds: string[]): Promise<Map<string, DailyTopic[]>> {
	const dailyTopicsByOwnerId = new Map(ownerIds.map((ownerId) => [ownerId, [] as DailyTopic[]]))
	if (!ownerIds.length) {
		return dailyTopicsByOwnerId
	}
	const [dailyLimitsByOwnerId, dailyTopicRows] = await Promise.all([
		loadDailyOwnerLimits(ownerIds),
		db
			.select({ id: topics.id, ownerId: topics.ownerId, frequency: topics.frequency })
			.from(topics)
			.where(and(inArray(topics.ownerId, ownerIds), isDailyTopic))
			.orderBy(topics.createdAt),
	])
	// fill each owner’s selection up to its limit
	for (const { ownerId, ...dailyTopic } of dailyTopicRows) {
		const ownerDailyTopics = dailyTopicsByOwnerId.get(ownerId)
		if (ownerDailyTopics && ownerDailyTopics.length < (dailyLimitsByOwnerId.get(ownerId)?.topicLimit ?? 0)) {
			// include the eligible topic
			ownerDailyTopics.push(dailyTopic)
		}
	}
	return dailyTopicsByOwnerId
}

/**
 * Returns how many scans each owner has left today. A failed or stopped scan does not count.
 */
export async function loadRemainingScansForOwners(ownerIds: string[]): Promise<Map<string, number>> {
	if (!ownerIds.length) {
		return new Map()
	}
	const [dailyLimitsByOwnerId, scanCountRows] = await Promise.all([
		loadDailyOwnerLimits(ownerIds),
		db
			.select({ ownerId: scans.ownerId, scanCount: count() })
			.from(scans)
			.where(
				and(
					inArray(scans.ownerId, ownerIds),
					ne(scans.status, "failed"),
					isNull(scans.stoppedAt),
					gte(scans.startedAt, startOfUtcDay(new Date())),
				),
			)
			.groupBy(scans.ownerId),
	])
	const scanCountByOwnerId = new Map(
		scanCountRows.map((scanCountRow) => [scanCountRow.ownerId, scanCountRow.scanCount]),
	)
	return new Map(
		[...dailyLimitsByOwnerId].map(([ownerId, dailyLimits]) => [
			ownerId,
			dailyLimits.isAdmin ? ADMIN_QUOTA : Math.max(0, dailyLimits.scanLimit - (scanCountByOwnerId.get(ownerId) ?? 0)),
		]),
	)
}
