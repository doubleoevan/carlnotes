// the month's estimate on the Topics a user pays for: each Topic's cost this UTC month from the cost read every page
// shares, plus its upcoming starts left in the month at its estimate, which the calendar read and each write return

import { topicKinds } from "@carlnotes/contracts/enums"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import type {
	ScanCalendarEstimate,
	ScanCalendarResponse,
	ScanCalendarTopicEstimate,
} from "@carlnotes/contracts/scanCalendar"
import { SCHEDULED_SLOT_LOOKAHEAD_MS } from "@carlnotes/contracts/scanSchedule"
import { toNextUtcMonthStart } from "@carlnotes/contracts/time"
import { isInspectionTopic, toTopicKind } from "@carlnotes/contracts/topicKinds"
import { toMonthRemainingStartCount, type UpcomingStart } from "@carlnotes/contracts/upcomingScans"
import { db } from "@carlnotes/db"
import { loadInspectionEstimateCentsByTopicId } from "@carlnotes/db/inspectionEstimates"
import { startOfUtcMonth } from "@carlnotes/db/quotas"
import { loadScanEstimateCents } from "@carlnotes/db/scanEstimates"
import { topics } from "@carlnotes/db/schema/topics"
import { toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { toOwningTeamEditFilter } from "@carlnotes/db/topicPermissions"
import { and, eq, inArray, sql } from "drizzle-orm"
import {
	loadTopicScheduledSlotSchedule,
	loadTopicScheduledSlotSchedules,
	SCHEDULE_PAGE_SIZE,
	type TopicScheduledSlotSchedule,
} from "./topicScheduledSlotSchedules"
import { loadUpcomingStarts } from "./upcomingStarts"

/**
 * Returns the month's estimate on the Topics the user pays for among those given, or null if they pay for none.
 */
async function loadScanCalendarEstimate({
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
		loadInspectionEstimateCentsByTopicId(inspectionTopics.map(({ topic }) => topic.id)),
	])

	// keyed by the Topic
	const monthCostCents = new Map(
		monthCostRows.map((costRow) => [costRow.topicId, toCentsFromDollars(Number(costRow.monthCostDollars))]),
	)
	const estimateCents = new Map([...scanEstimateCents, ...inspectionEstimateCents])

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

type CalendarMonth = Pick<
	ScanCalendarResponse,
	"scansLeftCount" | "skillsLeftCount" | "inspectionsLeftCount" | "estimate"
> & { remainingCountsByTopicKind: Record<string, number> }

// Count the whole account in bounded batches and reuse the visible projection on the first page.
export async function loadCalendarMonth(
	options: { userId: string; from: Date; topicCursor?: string; routeTopicId?: string },
	firstPage: { editableTopics: TopicScheduledSlotSchedule[]; upcomingStartsByTopicId: Map<string, UpcomingStart[]> },
	now: Date,
): Promise<CalendarMonth> {
	const { userId, from, topicCursor, routeTopicId } = options
	const filter =
		and(toOwningTeamEditFilter(userId), routeTopicId ? eq(topics.id, routeTopicId) : undefined) ?? sql`false`
	const to = new Date(now.getTime() + SCHEDULED_SLOT_LOOKAHEAD_MS)
	// Keep totals for all editable Topics and estimates only for the payer.
	const totals: CalendarMonth = {
		scansLeftCount: 0,
		remainingCountsByTopicKind: Object.fromEntries(topicKinds.map((kind) => [kind, 0])),
		skillsLeftCount: 0,
		inspectionsLeftCount: 0,
		estimate: null,
	}
	let afterId: string | undefined
	// Reuse the first projection unless reading a later tool page.
	let visible: typeof firstPage | undefined = topicCursor ? undefined : firstPage
	do {
		// Paid Topics may be only a subset of those the user can edit.
		const batch: TopicScheduledSlotSchedule[] =
			visible?.editableTopics ?? (await loadTopicScheduledSlotSchedules({ filter, afterId }, now))
		const starts =
			visible?.upcomingStartsByTopicId ?? (await loadUpcomingStarts({ calendarTopics: batch, from, to, now }))
		// Price the batch before releasing the projected starts.
		const estimate = await loadScanCalendarEstimate({
			userId,
			topicScheduledSlotSchedules: batch,
			upcomingStartsByTopicId: starts,
			now,
		})
		// Sum counts without charging Team editors for another owner's work.
		addMonthCounts(totals, batch, starts, now)
		if (estimate) {
			totals.estimate = addEstimates(totals.estimate, estimate)
		}

		// Release the batch before the next set of schedule and cost queries.
		afterId = batch.length === SCHEDULE_PAGE_SIZE ? batch.at(-1)?.topic.id : undefined
		visible = undefined
	} while (afterId)
	return totals
}

function addEstimates(total: ScanCalendarEstimate | null, batch: ScanCalendarEstimate): ScanCalendarEstimate {
	if (!total) {
		return batch
	}
	// Add cents directly without re-rounding a subtotal.
	total.monthCostCents += batch.monthCostCents
	total.monthEstimateCents += batch.monthEstimateCents
	total.forecastCents += batch.forecastCents
	total.topics.push(...batch.topics)
	return total
}

function addMonthCounts(
	totals: CalendarMonth,
	batch: TopicScheduledSlotSchedule[],
	starts: Map<string, UpcomingStart[]>,
	now: Date,
): void {
	// Keep Skill Scans in the overall count and also report their own total.
	for (const { topic } of batch) {
		const count = toMonthRemainingStartCount(starts.get(topic.id) ?? [], now)
		const kind = toTopicKind(topic)
		totals.remainingCountsByTopicKind[kind] = (totals.remainingCountsByTopicKind[kind] ?? 0) + count
		if (isInspectionTopic(topic)) {
			totals.inspectionsLeftCount += count
		} else {
			totals.scansLeftCount += count
			// Track the Skill subset without double counting.
			if (kind === "skill") {
				totals.skillsLeftCount = (totals.skillsLeftCount ?? 0) + count
			}
		}
	}
}
