// the rule that picks the Topics scheduled for a Scan now, from one narrow schedule row for each scan Topic, the
// Scheduled Slots its completed scheduled Scans recorded and its Schedule Changes, and the read of those schedule rows

import { type ScanSchedule, type ScheduledSlotChange, toCurrentScheduledSlot } from "@carlnotes/contracts/scanSchedule"
import { db } from "@carlnotes/db"
import { isCompletedScan } from "@carlnotes/db/scheduledScanReads"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { scanTopicFilter } from "@carlnotes/db/topicKindFilters"
import { and, asc, eq, gt, isNotNull, isNull, notExists, sql } from "drizzle-orm"

// how many scan Topics' schedule rows one read returns
export const SCAN_TOPIC_SCHEDULE_ROWS_PER_READ = 1000

// one scan Topic's schedule, and whether it has any completed Scan
export type ScanTopicScheduleRow = ScanSchedule & { topicId: string; hasCompletedScan: boolean }

// a Topic scheduled for a Scan now, the slot that Scan records, null for a first Scan, and the instant that slot
// started
export type ScheduledTopicSlot = { topicId: string; scheduledSlotAt: Date | null; startsAt: Date | null }

/**
 * Returns the Topics scheduled for a Scan now, with the slot each one records. A Topic with no completed Scan comes
 * first, for its first Scan, which records no slot. The others follow by the instant their slot started, then by Topic
 * id, so two Topics that share a slot start in id order whatever their owners' plans.
 */
export function toScheduledTopicSlots({
	scheduleRows,
	recordedScheduledSlotAtsByTopicId,
	scheduleChangesByTopicId,
	now,
}: {
	scheduleRows: ScanTopicScheduleRow[]
	recordedScheduledSlotAtsByTopicId: Map<string, Date[]>
	scheduleChangesByTopicId: Map<string, ScheduledSlotChange[]>
	now: Date
}): ScheduledTopicSlot[] {
	// a first Scan, or the slot the schedule module says is due
	const scheduledTopicSlots = scheduleRows.flatMap(
		({ topicId, hasCompletedScan, ...schedule }): ScheduledTopicSlot[] => {
			if (!hasCompletedScan) {
				return [{ topicId, scheduledSlotAt: null, startsAt: null }]
			}

			// a Topic with no slot due is left out
			const scheduledSlot = toCurrentScheduledSlot({
				schedule,
				scheduleChanges: scheduleChangesByTopicId.get(topicId) ?? [],
				recordedScheduledSlotAts: recordedScheduledSlotAtsByTopicId.get(topicId) ?? [],
				now,
			})
			return scheduledSlot
				? [{ topicId, scheduledSlotAt: scheduledSlot.scheduledAt, startsAt: scheduledSlot.startsAt }]
				: []
		},
	)

	// first Scans first, then the earliest slot, then the Topic id
	return scheduledTopicSlots.sort(compareScheduledTopicSlots)
}

/**
 * Orders two Topics scheduled for a Scan in sweep order: a first Scan first, then the earlier slot, then the Topic id.
 */
export function compareScheduledTopicSlots(left: ScheduledTopicSlot, right: ScheduledTopicSlot): number {
	const toSortTime = (scheduledTopicSlot: ScheduledTopicSlot): number => scheduledTopicSlot.startsAt?.getTime() ?? 0
	return toSortTime(left) - toSortTime(right) || left.topicId.localeCompare(right.topicId)
}

/**
 * Returns one narrow schedule row for each scan Topic whose schedule runs, up to 1,000 of them after a Topic id, by
 * Topic id. An inspection Topic runs Inspections and never a Scan, a paused schedule starts nothing, and a closing
 * account's Topics are left out.
 */
// ponytail: every scan Topic's schedule row each sweep, a page at a time. Keep a next slot column, or move the rule
// into sql, if scan Topics reach the hundreds of thousands
export async function loadScanTopicScheduleRows(afterTopicId?: string): Promise<ScanTopicScheduleRow[]> {
	// whether a Topic row has a completed Scan. drizzle drops the table name from a top-level column in a one-table
	// select, so the subquery nests in an outer sql fragment
	const completedScanQuery = sql`exists (select 1 from ${scans} where ${scans.topicId} = ${topics.id} and ${isCompletedScan})`
	return db
		.select({
			topicId: topics.id,
			frequency: topics.frequency,
			scheduledTime: topics.scheduledTime,
			scheduledDayOfWeek: topics.scheduledDayOfWeek,
			scheduledWeekOfMonth: topics.scheduledWeekOfMonth,
			scheduledTimeZone: topics.scheduledTimeZone,
			scheduledWeekStart: topics.scheduledWeekStart,
			scheduleSetAt: topics.scheduleSetAt,
			hasCompletedScan: sql<boolean>`${completedScanQuery}`,
		})
		.from(topics)
		.where(
			and(
				scanTopicFilter,
				isNull(topics.schedulePausedAt),
				afterTopicId === undefined ? undefined : gt(topics.id, afterTopicId),
				notExists(
					db
						.select({ id: users.id })
						.from(users)
						.where(and(eq(users.id, topics.ownerId), isNotNull(users.closingAt))),
				),
			),
		)
		.orderBy(asc(topics.id))
		.limit(SCAN_TOPIC_SCHEDULE_ROWS_PER_READ)
}
