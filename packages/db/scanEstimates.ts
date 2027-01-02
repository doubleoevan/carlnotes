// each scan Topic's estimate for one Scan: the average cost of its latest succeeded Scans that were not stopped, each
// with what it led to, else its owner's other Topics' average, else the default

import { ESTIMATE_AVERAGED_SCAN_COUNT, toScanEstimateCents } from "@carlnotes/contracts/scanEstimates"
import { and, desc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm"
import { db } from "./index"
import { scans } from "./schema/scans"
import { topics } from "./schema/topics"
import { toScanCostWithPodcastEpisode } from "./topicMonthCosts"

// a scan Topic as its estimate reads it
type EstimatedScanTopic = { id: string; ownerId: string }

/**
 * Returns each Topic's estimate for one Scan in cents, keyed by Topic id.
 */
export async function loadScanEstimateCents(estimatedTopics: EstimatedScanTopic[]): Promise<Map<string, number>> {
	if (estimatedTopics.length === 0) {
		return new Map()
	}

	// each Topic's own latest Scan costs, then its owner's for a Topic that has none
	const topicScanCosts = await loadLatestScanCosts(
		topics.id,
		inArray(
			topics.id,
			estimatedTopics.map((estimatedTopic) => estimatedTopic.id),
		),
	)
	const unscannedOwnerIds = [
		...new Set(
			estimatedTopics
				.filter((estimatedTopic) => !topicScanCosts.has(estimatedTopic.id))
				.map((estimatedTopic) => estimatedTopic.ownerId),
		),
	]
	const ownerScanCosts =
		unscannedOwnerIds.length > 0
			? await loadLatestScanCosts(topics.ownerId, inArray(topics.ownerId, unscannedOwnerIds))
			: new Map<string, number[]>()

	// the first that exists sets each Topic's estimate
	return new Map(
		estimatedTopics.map((estimatedTopic) => [
			estimatedTopic.id,
			toScanEstimateCents({
				topicScanCostDollars: topicScanCosts.get(estimatedTopic.id) ?? [],
				ownerScanCostDollars: ownerScanCosts.get(estimatedTopic.ownerId) ?? [],
			}),
		]),
	)
}

// the costs in dollars of the latest succeeded Scans that were not stopped, newest first, grouped by a Topic's id or
// its owner's id
async function loadLatestScanCosts(
	groupColumn: typeof topics.id | typeof topics.ownerId,
	groupFilter: SQL,
): Promise<Map<string, number[]>> {
	// Probe the Topic and start-time index before ranking any owner's combined history.
	const eligible = and(eq(scans.topicId, topics.id), eq(scans.status, "succeeded"), isNull(scans.stoppedAt))
	const latest = db
		.select({ startedAt: scans.startedAt, cost: toScanCostWithPodcastEpisode().as("scan_cost") })
		.from(scans)
		.where(eligible)
		.orderBy(desc(scans.startedAt))
		.limit(ESTIMATE_AVERAGED_SCAN_COUNT)
		.as("latest_scans")

	// An owner's ten newest Scans are among the ten newest of each of their Topics.
	const scanRank = sql<number>`row_number() over (partition by ${groupColumn} order by ${latest.startedAt} desc)`
	const rankedScans = db
		.select({
			groupId: sql<string>`${groupColumn}`.as("group_id"),
			startedAt: latest.startedAt,
			cost: latest.cost,
			scanRank: scanRank.as("scan_rank"),
		})
		.from(topics)
		.crossJoinLateral(latest)
		.where(groupFilter)
		.as("ranked_scans")

	// the newest ten of each group
	const costRows = await db
		.select({ groupId: rankedScans.groupId, cost: rankedScans.cost })
		.from(rankedScans)
		.where(sql`${rankedScans.scanRank} <= ${ESTIMATE_AVERAGED_SCAN_COUNT}`)
		.orderBy(desc(rankedScans.startedAt))

	// grouped, newest first
	const costsByGroupId = new Map<string, number[]>()
	for (const { groupId, cost } of costRows) {
		costsByGroupId.set(groupId, [...(costsByGroupId.get(groupId) ?? []), Number(cost)])
	}
	return costsByGroupId
}
