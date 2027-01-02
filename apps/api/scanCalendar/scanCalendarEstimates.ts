// the month's estimate on the Topics a user pays for: each Topic's cost this UTC month from the cost read every page
// shares, plus its upcoming starts left in the month at its estimate, which the calendar read and each write return

import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import type { ScanCalendarEstimate, ScanCalendarTopicEstimate } from "@carlnotes/contracts/scanCalendar"
import { toNextUtcMonthStart } from "@carlnotes/contracts/time"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { toMonthRemainingStartCount, type UpcomingStart } from "@carlnotes/contracts/upcomingScans"
import { db } from "@carlnotes/db"
import { loadInspectionEstimateCents } from "@carlnotes/db/inspectionEstimates"
import { startOfUtcMonth } from "@carlnotes/db/quotas"
import { loadScanEstimateCents } from "@carlnotes/db/scanEstimates"
import { topics } from "@carlnotes/db/schema/topics"
import { toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { inArray } from "drizzle-orm"
import { loadTopicScheduledSlotSchedule, type TopicScheduledSlotSchedule } from "./topicScheduledSlotSchedules"
import { loadUpcomingStarts } from "./upcomingStarts"

/**
 * Returns the month's estimate on the Topics the user pays for among those given, or null if they pay for none.
 */
export async function loadScanCalendarEstimate({
	userId,
	topicScheduledSlotSchedules,
	upcomingStartsByTopicId,
	now,
}: {
	userId: string
	topicScheduledSlotSchedules: TopicScheduledSlotSchedule[]
	upcomingStartsByTopicId: Map<string, UpcomingStart[]>
	now: Date
}): Promise<ScanCalendarEstimate | null> {
	// a user who pays for no Topic has no estimate
	const paidTopics = topicScheduledSlotSchedules.filter(({ topic }) => topic.ownerId === userId)
	if (paidTopics.length === 0) {
		return null
	}

	// each Topic's row, and their totals
	const topicEstimates = await toTopicEstimates(paidTopics, upcomingStartsByTopicId, now)
	const monthCostCents = topicEstimates.reduce((total, topicEstimate) => total + topicEstimate.monthCostCents, 0)
	const monthEstimateCents = topicEstimates.reduce(
		(total, topicEstimate) => total + topicEstimate.monthEstimateCents,
		0,
	)
	return {
		monthCostCents,
		forecastCents: monthEstimateCents - monthCostCents,
		monthEstimateCents,
		topics: topicEstimates,
	}
}

/**
 * Returns one Topic's estimate for the month after a write, or null for a user who does not pay for it.
 */
export async function loadTopicEstimate({
	userId,
	topicId,
	now = new Date(),
}: {
	userId: string
	topicId: string
	now?: Date
}): Promise<ScanCalendarTopicEstimate | null> {
	// only the Topic's payer sees its dollars
	const topicScheduledSlotSchedule = await loadTopicScheduledSlotSchedule(topicId, now)
	if (!topicScheduledSlotSchedule || topicScheduledSlotSchedule.topic.ownerId !== userId) {
		return null
	}

	// its upcoming starts through the rest of the month, as the calendar read places them
	const upcomingStartsByTopicId = await loadUpcomingStarts({
		calendarTopics: [topicScheduledSlotSchedule],
		from: now,
		to: toNextUtcMonthStart(now),
		now,
	})
	const [topicEstimate] = await toTopicEstimates([topicScheduledSlotSchedule], upcomingStartsByTopicId, now)
	return topicEstimate ?? null
}

// each Topic's cost so far, its upcoming starts left in the UTC month, and its estimate for one of them
async function toTopicEstimates(
	paidTopics: TopicScheduledSlotSchedule[],
	upcomingStartsByTopicId: Map<string, UpcomingStart[]>,
	now: Date,
): Promise<ScanCalendarTopicEstimate[]> {
	// the costs so far, the scan Topics' estimates, and the inspection Topics' existing estimates
	const scanTopics = paidTopics.filter(({ topic }) => !isInspectionTopic(topic))
	const inspectionTopics = paidTopics.filter(({ topic }) => isInspectionTopic(topic))
	const [monthCostRows, scanEstimateCents, inspectionEstimateCents] = await Promise.all([
		db
			.select({ topicId: topics.id, monthCostDollars: toTopicCostSince(topics.id, startOfUtcMonth(now)) })
			.from(topics)
			.where(
				inArray(
					topics.id,
					paidTopics.map(({ topic }) => topic.id),
				),
			),
		loadScanEstimateCents(scanTopics.map(({ topic }) => ({ id: topic.id, ownerId: topic.ownerId }))),
		Promise.all(inspectionTopics.map(({ topic }) => loadInspectionEstimateCents(topic.id))),
	])

	// keyed by the Topic
	const monthCostCents = new Map(
		monthCostRows.map((costRow) => [costRow.topicId, toCentsFromDollars(Number(costRow.monthCostDollars))]),
	)
	const estimateCents = new Map([
		...scanEstimateCents,
		...inspectionTopics.map(({ topic }, i): [string, number] => [topic.id, inspectionEstimateCents[i] ?? 0]),
	])

	// the upcoming starts the calendar shows before the UTC month turns, at the Topic's estimate
	return paidTopics.map(({ topic }) => {
		const scheduledLeftCount = toMonthRemainingStartCount(upcomingStartsByTopicId.get(topic.id) ?? [], now)
		const topicMonthCostCents = monthCostCents.get(topic.id) ?? 0
		return {
			topicId: topic.id,
			monthCostCents: topicMonthCostCents,
			scheduledLeftCount,
			monthEstimateCents: topicMonthCostCents + (estimateCents.get(topic.id) ?? 0) * scheduledLeftCount,
		}
	})
}
