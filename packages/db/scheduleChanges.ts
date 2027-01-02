// the read of each Topic's Schedule Changes that the scan sweep, the Inspection sweep, and the estimates share: the
// moves and the skips of single Scheduled Slots, as the schedule module reads them

import { SCHEDULED_SLOT_LOOKBACK_MS, type ScheduledSlotChange } from "@carlnotes/contracts/scanSchedule"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { and, gte, inArray, ne } from "drizzle-orm"
import { db } from "./index"
import { scheduleChanges } from "./schema/scanCalendar"

import { topics } from "./schema/topics"

// Share the local recurrence fields across calendar, chat and sweep reads.
export const topicScheduleColumns = {
	frequency: topics.frequency,
	scheduledTime: topics.scheduledTime,
	scheduledDayOfWeek: topics.scheduledDayOfWeek,
	scheduledWeekOfMonth: topics.scheduledWeekOfMonth,
	scheduledTimeZone: topics.scheduledTimeZone,
}

// how far back a slot's date is read: as far as a slot can still be due, and a day more because the read compares
// UTC dates, so a slot dated in a time zone behind UTC stays in it
const SCHEDULE_CHANGE_LOOKBACK_MS = SCHEDULED_SLOT_LOOKBACK_MS + DAY_MS

/**
 * Returns each Topic's moves and skips of the slots dated a month and a day before now or later, for the given Topics,
 * or for every Topic if none are given. A move of every slot changes the schedule itself, so it is not read.
 */
export async function loadScheduleChanges({
	now,
	topicIds,
}: {
	now: Date
	topicIds?: string[]
}): Promise<Map<string, ScheduledSlotChange[]>> {
	// an empty list of Topics reads nothing
	const scheduleChangesByTopicId = new Map<string, ScheduledSlotChange[]>()
	if (topicIds?.length === 0) {
		return scheduleChangesByTopicId
	}

	// the moves and skips since the lookback's date
	const sinceDate = toUtcDay(new Date(now.getTime() - SCHEDULE_CHANGE_LOOKBACK_MS))
	const scheduleChangeRows = await db
		.select({
			topicId: scheduleChanges.topicId,
			kind: scheduleChanges.kind,
			scheduledSlotDate: scheduleChanges.scheduledSlotDate,
			movedTo: scheduleChanges.movedTo,
		})
		.from(scheduleChanges)
		.where(
			and(
				ne(scheduleChanges.kind, "moveAll"),
				gte(scheduleChanges.scheduledSlotDate, sinceDate),
				topicIds ? inArray(scheduleChanges.topicId, topicIds) : undefined,
			),
		)

	// grouped by Topic. a move or a skip always names its slot's date
	for (const { topicId, kind, scheduledSlotDate, movedTo } of scheduleChangeRows) {
		if (kind !== "moveAll" && scheduledSlotDate) {
			const scheduleChange = { kind, scheduledSlotDate, movedTo }
			scheduleChangesByTopicId.set(topicId, [...(scheduleChangesByTopicId.get(topicId) ?? []), scheduleChange])
		}
	}
	return scheduleChangesByTopicId
}
