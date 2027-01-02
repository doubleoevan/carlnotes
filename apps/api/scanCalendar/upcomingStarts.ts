// the upcoming starts of a set of Topics, as their sweeps will run them: each scan Topic's slots with the daily topic
// limit and the daily Scans cutoff, and each inspection Topic's slots with its retry, which the calendar read and the
// month's estimate share

import { isDailyFrequency } from "@carlnotes/contracts/enums"
import { type ScheduledInspectionHistoryRow, toUpcomingInspectionStarts } from "@carlnotes/contracts/inspectionSchedule"
import { SCHEDULED_SLOT_LOOKBACK_MS } from "@carlnotes/contracts/scanSchedule"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { toUpcomingScanStarts, type UpcomingStart } from "@carlnotes/contracts/upcomingScans"
import { db } from "@carlnotes/db"
import { isWithinDailyTopicLimit, loadDailyTopicIdsForOwners } from "@carlnotes/db/dailyTopicLimits"
import { loadInspectionHistories } from "@carlnotes/db/inspectionHistories"
import { loadDailyScansCutoffOwnerIds, loadRecordedScheduledSlotAts } from "@carlnotes/db/scheduledScanReads"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { inArray, sql } from "drizzle-orm"
import type { TopicScheduledSlotSchedule } from "./topicScheduledSlotSchedules"

// what the upcoming starts of a scan Topic read beyond its schedule
type ScanTopicLatestScans = { lastSucceededAt: Date | null; hasRunningScan: boolean }

// what the upcoming starts read beyond each Topic's schedule: the scan Topics' recorded slots and Scans, the inspection
// Topics' latest Inspections, and the owners' daily topic allowances and daily Scans cutoffs
type UpcomingStartReads = {
	recordedScheduledSlotAtsByTopicId: Map<string, Date[]>
	scanTopicLatestScans: Map<string, ScanTopicLatestScans>
	inspectionHistories: Map<string, ScheduledInspectionHistoryRow[]>
	dailyTopicIdsByOwner: Map<string, Set<string>>
	dailyScansCutoffOwnerIds: Set<string>
}

/**
 * Returns each Topic's upcoming starts in a range, as its sweep will run them, with the slot due now even if it started
 * before the range.
 */
export async function loadUpcomingStarts({
	calendarTopics,
	from,
	to,
	now,
}: {
	calendarTopics: TopicScheduledSlotSchedule[]
	from: Date
	to: Date
	now: Date
}): Promise<Map<string, UpcomingStart[]>> {
	// the scan Topics' recorded slots, last successes and running Scans, the inspection Topics' latest Inspections, and
	// the owners' daily topic allowances and daily Scans cutoffs
	const scanTopics = calendarTopics.filter(({ topic }) => !isInspectionTopic(topic))
	const scanTopicIds = scanTopics.map(({ topic }) => topic.id)
	const dailyScanTopics = scanTopics.filter(({ topic }) => isDailyFrequency(topic.frequency))
	const dailyOwnerIds = [...new Set(dailyScanTopics.map(({ topic }) => topic.ownerId))]
	const [
		recordedScheduledSlotAtsByTopicId,
		scanTopicLatestScans,
		inspectionHistories,
		dailyTopicIdsByOwner,
		dailyScansCutoffOwnerIds,
	] = await Promise.all([
		loadRecordedScheduledSlotAts(scanTopicIds, now),
		loadScanTopicLatestScans(scanTopicIds),
		loadInspectionHistories(
			calendarTopics.filter(({ topic }) => isInspectionTopic(topic)).map(({ topic }) => topic.id),
		),
		loadDailyTopicIdsForOwners(dailyOwnerIds),
		loadDailyScansCutoffOwnerIds({ ownerIds: dailyOwnerIds, now, stage: "api-route" }),
	])

	// each Topic's starts
	const upcomingStartReads: UpcomingStartReads = {
		recordedScheduledSlotAtsByTopicId,
		scanTopicLatestScans,
		inspectionHistories,
		dailyTopicIdsByOwner,
		dailyScansCutoffOwnerIds,
	}

	// keyed by the Topic, from far enough back to keep the slot due now
	const projectionFrom = new Date(Math.min(from.getTime(), now.getTime() - SCHEDULED_SLOT_LOOKBACK_MS))
	return new Map(
		calendarTopics.map((calendarTopic) => [
			calendarTopic.topic.id,
			toTopicUpcomingStarts(calendarTopic, upcomingStartReads, { from: projectionFrom, to, now }),
		]),
	)
}

// one Topic's upcoming starts. a daily Topic over its owner's daily topic limit and a paused repository have none
function toTopicUpcomingStarts(
	{
		topic,
		schedule,
		scheduleChanges: scheduledSlotChanges,
		inspectionScheduledSlotSchedule,
	}: TopicScheduledSlotSchedule,
	upcomingStartReads: UpcomingStartReads,
	range: { from: Date; to: Date; now: Date },
): UpcomingStart[] {
	// an inspection Topic's starts follow its inspection schedule
	if (inspectionScheduledSlotSchedule) {
		return inspectionScheduledSlotSchedule.isPaused
			? []
			: toUpcomingInspectionStarts({
					...inspectionScheduledSlotSchedule,
					scheduleChanges: scheduledSlotChanges,
					inspectionHistory: upcomingStartReads.inspectionHistories.get(topic.id) ?? [],
					...range,
				})
	}

	// a scan Topic over the daily topic limit has none
	if (!schedule || !isWithinDailyTopicLimit(topic, upcomingStartReads.dailyTopicIdsByOwner.get(topic.ownerId))) {
		return []
	}

	// a scan Topic's starts follow its own schedule, with the daily Scans cutoff for a daily Topic past it
	const scanTopicLatestScan = upcomingStartReads.scanTopicLatestScans.get(topic.id)
	const isPastDailyScansCutoff =
		isDailyFrequency(topic.frequency) && upcomingStartReads.dailyScansCutoffOwnerIds.has(topic.ownerId)
	return toUpcomingScanStarts({
		schedule,
		scheduleChanges: scheduledSlotChanges,
		recordedScheduledSlotAts: upcomingStartReads.recordedScheduledSlotAtsByTopicId.get(topic.id) ?? [],
		hasRunningScan: scanTopicLatestScan?.hasRunningScan ?? false,
		dailyScansCutoff: isPastDailyScansCutoff
			? { lastSucceededScanAt: scanTopicLatestScan?.lastSucceededAt ?? null }
			: null,
		...range,
	})
}

// each scan Topic's last succeeded start, and whether a Scan of it is running, in one grouped read
async function loadScanTopicLatestScans(scanTopicIds: string[]): Promise<Map<string, ScanTopicLatestScans>> {
	// no scan Topic upcomingStartReads nothing
	const scanTopicLatestScans = new Map<string, ScanTopicLatestScans>()
	if (scanTopicIds.length === 0) {
		return scanTopicLatestScans
	}

	// the two facts of a Topic row's Scans, each one read from an index: the latest success, and a running Scan.
	// drizzle drops the table name from a top-level column in a one-table select, so each subquery nests in an outer sql
	// fragment
	const lastSucceededAtQuery = sql`(select ${scans.startedAt} from ${scans} where ${scans.topicId} = ${topics.id} and ${scans.status} = 'succeeded' order by ${scans.startedAt} desc limit 1)`
	const runningScanQuery = sql`exists (select 1 from ${scans} where ${scans.topicId} = ${topics.id} and ${scans.status} = 'running')`
	const statRows = await db
		.select({
			topicId: topics.id,
			lastSucceededAt: sql<Date | null>`${lastSucceededAtQuery}`.mapWith(scans.startedAt).as("last_succeeded_at"),
			hasRunningScan: sql<boolean>`${runningScanQuery}`.as("has_running_scan"),
		})
		.from(topics)
		.where(inArray(topics.id, scanTopicIds))

	// keyed by the Topic
	for (const { topicId, ...scanTopicLatestScan } of statRows) {
		scanTopicLatestScans.set(topicId, scanTopicLatestScan)
	}
	return scanTopicLatestScans
}
