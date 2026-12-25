// what each Schedule Change row on a page of the news changed: a move's new start, a skip's slot date, or the schedule
// sentence a move of them all set, read for the page's rows alone

import type { ScanSchedule } from "@carlnotes/contracts/scanSchedule"
import { toMovedSchedule } from "@carlnotes/contracts/scheduleChangeRules"
import { toScheduleSentence } from "@carlnotes/contracts/scheduleLabels"
import type { NewsEventKind, NewsEventScheduleChange } from "@carlnotes/contracts/topicUpdates"
import { db } from "@carlnotes/db"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { topics } from "@carlnotes/db/schema/topics"
import { inArray } from "drizzle-orm"
import { loadTopicScheduledSlotSchedules } from "../scanCalendar/topicScheduledSlotSchedules"

/**
 * Returns each Schedule Change row's change by the row's id. A move of them all keeps its Topic's frequency, so its
 * sentence is that frequency at the moved start's time and day in the Topic's time zone.
 */
export async function loadNewsScheduleChanges(
	newsEventRows: { kind: NewsEventKind; id: string }[],
	now: Date = new Date(),
): Promise<Map<string, NewsEventScheduleChange>> {
	// the page's Schedule Changes, if it has any
	const scheduleChangeIds = newsEventRows.flatMap((row) => (row.kind === "scheduleChange" ? [row.id] : []))
	if (scheduleChangeIds.length === 0) {
		return new Map()
	}
	const scheduleChangeRows = await db
		.select({
			id: scheduleChanges.id,
			topicId: scheduleChanges.topicId,
			kind: scheduleChanges.kind,
			movedTo: scheduleChanges.movedTo,
			scheduledSlotDate: scheduleChanges.scheduledSlotDate,
		})
		.from(scheduleChanges)
		.where(inArray(scheduleChanges.id, scheduleChangeIds))

	// the schedule of each Topic whose slots all moved
	const moveAllTopicIds = [
		...new Set(scheduleChangeRows.flatMap((row) => (row.kind === "moveAll" ? [row.topicId] : []))),
	]
	const topicScheduledSlotSchedules =
		moveAllTopicIds.length > 0 ? await loadTopicScheduledSlotSchedules(inArray(topics.id, moveAllTopicIds), now) : []
	const schedulesByTopicId = new Map(topicScheduledSlotSchedules.map(({ topic, schedule }) => [topic.id, schedule]))

	// each row's change
	return new Map(
		scheduleChangeRows.map((row) => [
			row.id,
			{
				kind: row.kind,
				movedTo: row.movedTo?.toISOString() ?? null,
				scheduledSlotDate: row.kind === "moveAll" ? null : row.scheduledSlotDate,
				scheduleSentence:
					row.kind === "moveAll" ? toMoveAllSentence(schedulesByTopicId.get(row.topicId), row.movedTo) : null,
			},
		]),
	)
}

// the sentence of the schedule a move of them all set, or null for a Topic with no slots now
function toMoveAllSentence(schedule: ScanSchedule | null | undefined, movedTo: Date | null): string | null {
	if (!schedule || !movedTo) {
		return null
	}
	return toScheduleSentence({
		...schedule,
		...toMovedSchedule({ schedule, movedTo, timeZone: schedule.scheduledTimeZone }),
	})
}
