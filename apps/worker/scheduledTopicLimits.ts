// the limits that the scheduled Topics' owners' plans and budgets set on the sweep: the daily topic limit, the daily
// Topics that run weekly past the daily scans cutoff, the owners whose key budget is spent, and the free owners past the
// scheduled scans cutoff
import { isDailyFrequency } from "@carlnotes/contracts/enums"
import { HOUR_MS, MINUTE_MS, toUtcMonth } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { type DailySpendCutoffState, isDailySpendCutoffPassed } from "@carlnotes/db/dailySpendCutoffs"
import { dailyTopicIdsWithinLimit, loadDailyTopicIdsForOwners } from "@carlnotes/db/dailyTopicLimits"
import { loadDailyScansCutoffPassedByUserId } from "@carlnotes/db/monthlyBudgetCutoffs"
import { toPlanUserIdQuery } from "@carlnotes/db/recordedSpend"
import { cacheJsonBatch } from "@carlnotes/db/redis"
import { runWithRequestMemo } from "@carlnotes/db/requestMemo"
import { scans } from "@carlnotes/db/schema/scans"
import { users } from "@carlnotes/db/schema/users"
import { loadBudgetExhaustedUserIds } from "@carlnotes/models/litellm"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, gte, inArray, sql } from "drizzle-orm"
import { frequencyWindowMs } from "./scheduledTopicFilter"
import type { StartScheduledTopicPageOptions, Topic } from "./scheduledTopicScans"

// how long an owner's daily scans cutoff result stays in Redis, so a daily Topic held to weekly reads its owner's cutoff
// once an hour instead of on every sweep
const DAILY_SCANS_CUTOFF_TTL_MS = HOUR_MS

// how long an owner's key budget result stays in Redis, so an owner whose Topics are on several of a sweep's pages,
// or in a sweep that follows within the minute, has the proxy asked once
const KEY_BUDGET_TTL_MS = MINUTE_MS

// the daily Topics that each owner's plan still runs, the daily Topics that run weekly and scanned in the past seven
// days, and the owners whose key budget is spent
export type ScheduledTopicLimits = Pick<
	StartScheduledTopicPageOptions,
	"dailyTopicIdsByOwner" | "dailyTopicOnWeeklyScanIds" | "budgetExhaustedOwnerIds"
>

/**
 * Loads plan limits and budget cutoffs for the current page of scheduled Topics.
 */
export function loadScheduledTopicLimits(scheduledTopics: Topic[], now: Date): Promise<ScheduledTopicLimits> {
	return runWithRequestMemo(async () => {
		// load the three limits at once, inside the memo
		const [dailyTopicIdsByOwner, dailyTopicOnWeeklyScanIds, budgetExhaustedOwnerIds] = await Promise.all([
			loadDailyTopicIdsByOwner(scheduledTopics),
			loadDailyTopicOnWeeklyScanIds(scheduledTopics, now),
			loadBudgetExhaustedOwnerIds(scheduledTopics),
		])
		return { dailyTopicIdsByOwner, dailyTopicOnWeeklyScanIds, budgetExhaustedOwnerIds }
	})
}

/**
 * Whether the sweep still runs this Topic under its owner's daily topic limit. A Topic on a weekly frequency
 * draws on no daily allowance at all, so the limit never touches it.
 */
export function isWithinDailyTopicLimit(
	topic: Pick<Topic, "id" | "frequency">,
	ownerDailyTopicIds: Set<string> | undefined,
): boolean {
	return !isDailyFrequency(topic.frequency) || Boolean(ownerDailyTopicIds?.has(topic.id))
}

// the daily Topics that each owner's plan can run, keyed by the owner for reuse
async function loadDailyTopicIdsByOwner(scheduledTopics: Topic[]): Promise<Map<string, Set<string>>> {
	const { ownerIds } = toDailyTopicOwners(scheduledTopics)
	const [ownerId] = ownerIds
	if (ownerId && ownerIds.length === 1) {
		return new Map([[ownerId, await dailyTopicIdsWithinLimit(ownerId)]])
	}
	return loadDailyTopicIdsForOwners(ownerIds)
}

/**
 * Returns the ids of the scheduled Topics' owners whose key budget is spent, reading every owner's budget together, and
 * from Redis if it was read in the past minute. An owner who has no key is left out, and so is every owner if the read
 * fails.
 */
export async function loadBudgetExhaustedOwnerIds(scheduledTopics: Pick<Topic, "ownerId">[]): Promise<Set<string>> {
	// a read that throws an error is reported, and no owner's budget counts as spent
	return loadMatchingOwnerIds({
		ownerIds: [...new Set(scheduledTopics.map((topic) => topic.ownerId))],
		readDescription: "the key budgets",
		toKey: (ownerId) => `key-budget-exhausted:${ownerId}`,
		ttlMs: KEY_BUDGET_TTL_MS,
		loadMissing: async (ownerIds) => {
			const exhaustedOwnerIds = await loadBudgetExhaustedUserIds(ownerIds)
			return new Map(ownerIds.map((ownerId) => [ownerId, exhaustedOwnerIds.has(ownerId)]))
		},
	})
}

/**
 * Returns the ids of the scheduled daily Topics that scanned in the past seven days and whose owner's spend is past the
 * daily scans cutoff, past which a daily Topic scans weekly. Each owner's cutoff result is cached in Redis for an hour.
 * A failed cutoff read is reported, and the Topics scan daily.
 */
export async function loadDailyTopicOnWeeklyScanIds(scheduledTopics: Topic[], now: Date): Promise<Set<string>> {
	// the distinct owners of the scheduled daily Topics whose spend is past the daily scans cutoff
	const { dailyTopics, ownerIds } = toDailyTopicOwners(scheduledTopics)
	const cutoffPassedOwnerIds = await loadMatchingOwnerIds({
		ownerIds,
		readDescription: "the daily scans cutoffs",
		toKey: (ownerId) => `daily-scans-cutoff:${toUtcMonth(now)}:${ownerId}`,
		ttlMs: DAILY_SCANS_CUTOFF_TTL_MS,
		loadMissing: loadDailyScansCutoffPassedByUserId,
	})

	// the daily Topics of the owners past the cutoff. none means no Scan read
	const cutoffPassedDailyTopicIds = dailyTopics
		.filter((topic) => cutoffPassedOwnerIds.has(topic.ownerId))
		.map((topic) => topic.id)
	if (cutoffPassedDailyTopicIds.length === 0) {
		return new Set()
	}

	// of those, the Topics with a Scan that succeeded in the past week
	const scannedTopicRows = await db
		.selectDistinct({ topicId: scans.topicId })
		.from(scans)
		.where(
			and(
				inArray(scans.topicId, cutoffPassedDailyTopicIds),
				eq(scans.status, "succeeded"),
				gte(scans.startedAt, new Date(now.getTime() - frequencyWindowMs("weekly"))),
			),
		)
	return new Set(scannedTopicRows.flatMap((scannedTopicRow) => scannedTopicRow.topicId ?? []))
}

/**
 * Returns the scheduled Topics' owners who are free and not admins while the scheduled scans cutoff is passed, in one
 * query. Below the cutoff, or after a failed read, which is reported, it returns no owner.
 */
export async function loadDailySpendCutoffOwnerIds(
	scheduledTopics: Pick<Topic, "ownerId">[],
	cutoffState: DailySpendCutoffState,
): Promise<Set<string>> {
	// below the cutoff, or with no scheduled Topic, nothing is read
	const ownerIds = [...new Set(scheduledTopics.map((topic) => topic.ownerId))]
	if (ownerIds.length === 0 || !isDailySpendCutoffPassed(cutoffState, "scheduledScans")) {
		return new Set()
	}

	// the free owners who are not admins among the scheduled Topics' owners
	try {
		const freeOwnerRows = await db
			.select({ id: users.id })
			.from(users)
			.where(and(inArray(users.id, ownerIds), sql`${users.id} in ${toPlanUserIdQuery("free")}`))
		return new Set(freeOwnerRows.map((freeOwnerRow) => freeOwnerRow.id))
	} catch (error) {
		// a failed read pauses no owner
		console.error("could not read the free owners past the scheduled scans cutoff", error)
		reportError(error, "scheduled-scan", { read: "daily-spend-cutoff-owners" })
		return new Set()
	}
}

// the scheduled Topics on a daily frequency, and the distinct ids of their owners
function toDailyTopicOwners(scheduledTopics: Topic[]): { dailyTopics: Topic[]; ownerIds: string[] } {
	const dailyTopics = scheduledTopics.filter((topic) => isDailyFrequency(topic.frequency))
	return { dailyTopics, ownerIds: [...new Set(dailyTopics.map((topic) => topic.ownerId))] }
}

// the distinct owners to read, how a failed read names what it read, each owner's key and time to live in Redis, and
// the one read of every owner whose result Redis does not hold
type LoadMatchingOwnerIdsOptions = {
	ownerIds: string[]
	readDescription: string
	toKey: (ownerId: string) => string
	ttlMs: number
	loadMissing: (ownerIds: string[]) => Promise<Map<string, boolean>>
}

// the ids of the owners whose result matches. a read that throws an error is reported and stored nowhere, and no owner
// matches
async function loadMatchingOwnerIds({
	ownerIds,
	readDescription,
	...cacheJsonBatchOptions
}: LoadMatchingOwnerIdsOptions): Promise<Set<string>> {
	try {
		const isMatchingByOwnerId = await cacheJsonBatch({ ids: ownerIds, ...cacheJsonBatchOptions })
		return new Set(ownerIds.filter((ownerId) => isMatchingByOwnerId.get(ownerId)))
	} catch (error) {
		// report the failed read and match no owner
		console.error(`could not read ${readDescription}`, error)
		reportError(error, "scheduled-scan", { read: readDescription })
		return new Set()
	}
}
