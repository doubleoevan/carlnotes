// the Scan Calendar's drop rules both apps share: the check of a drop or a picked time under the schedule rules, the
// requests a move sends, and the quarter hour a picked time saves at

import type { ScanCalendarEntry, ScanCalendarTopic, ScheduleChangePayload } from "@carlnotes/contracts/scanCalendar"
import { SCAN_CALENDAR_FORBIDDEN_TEXT, toScheduleRefusalText } from "@carlnotes/contracts/scanCalendarRefusals"
import type { ScanSchedule, ScheduledSlotChange } from "@carlnotes/contracts/scanSchedule"
import {
	canMoveAllScheduledSlots,
	QUARTER_HOUR_MINUTES,
	toScheduleChangeRefusal,
} from "@carlnotes/contracts/scheduleChangeRules"
import { MINUTE_MS, toTimeZoneDateInstant } from "@carlnotes/contracts/time"
import {
	SCAN_CALENDAR_PUSH_REFUSAL_TEXT,
	toAlreadyRanRefusalText,
	toPausedRefusalText,
	toRetryRefusalText,
	toSkippedRefusalText,
} from "./scanCalendarCopy"

// what a drop or a picked time does: a refusal with the toast that says why, a move of the one slot, or a choice
// between the one slot and them all
export type ScanCalendarDropDecision =
	| { kind: "refused"; text: string }
	| { kind: "moveOne" }
	| { kind: "askMoveChoice" }
	| { kind: "confirmMoveAll" }

// a moved time falls on a quarter hour
const QUARTER_HOUR_MS = QUARTER_HOUR_MINUTES * MINUTE_MS

/**
 * Returns what a drop or a picked time does, by the rules the server holds: a refusal with its toast, a move of the
 * one slot, a choice between it and them all, or a move of them all alone for a time that has passed. A weekdays slot
 * moved off its day moves alone. The calendar's own entries of the Topic supply its moves and skips.
 */
export function toDropDecision({
	entry,
	topic,
	entries,
	movedTo,
	now,
}: {
	entry: ScanCalendarEntry
	topic: ScanCalendarTopic
	entries: ScanCalendarEntry[]
	movedTo: Date
	now: Date
}): ScanCalendarDropDecision {
	// an entry that cannot move says why
	const schedule = toTopicSchedule(topic)
	const unmovableText = toUnmovableText(entry, topic)
	if (unmovableText || !schedule || !entry.scheduledSlotDate) {
		return { kind: "refused", text: unmovableText ?? toScheduleRefusalText("noScheduledSlot", entry.kind) }
	}

	// the move rules, with the Topic's moves and skips the calendar shows
	const scheduledSlot = {
		scheduledSlotDate: entry.scheduledSlotDate,
		// noon on the slot's date in the Topic's time zone, which lies inside the slot's day, week and month
		scheduledAt: toTimeZoneDateInstant(entry.scheduledSlotDate, 12, schedule.scheduledTimeZone),
	}
	const scheduleChanges = toTopicScheduleChanges(entries, topic.id)
	const moveRules = { schedule, scheduleChanges, scheduledSlot, movedTo, now }
	const reason = toScheduleChangeRefusal(moveRules)
	const canMoveAll = canMoveAllScheduledSlots(schedule, scheduledSlot, movedTo)

	// a time that has passed can only move them all, which rewrites the schedule's rule
	if (reason === "past" && canMoveAll && !toScheduleChangeRefusal({ ...moveRules, isMoveAll: true })) {
		return { kind: "confirmMoveAll" }
	}
	if (reason) {
		return { kind: "refused", text: toScheduleRefusalText(reason, entry.kind) }
	}
	return canMoveAll ? { kind: "askMoveChoice" } : { kind: "moveOne" }
}

// why an entry cannot move at all, or null for an upcoming slot of a Topic the user may edit: a followed Topic, a past
// or running Scan or Inspection, a retry, a push inspection, a paused schedule's slot, and a skipped slot
function toUnmovableText(entry: ScanCalendarEntry, topic: ScanCalendarTopic): string | null {
	// who may move it
	if (!topic.canEdit) {
		return SCAN_CALENDAR_FORBIDDEN_TEXT
	}

	// Scans and Inspections that have started
	if (entry.state === "running") {
		return toScheduleRefusalText("running", entry.kind)
	}
	if (entry.state === "succeeded" || entry.state === "failed") {
		return toAlreadyRanRefusalText(entry.kind)
	}

	// a start with no slot to move, and a paused schedule's slot
	if (entry.state === "retry") {
		return toRetryRefusalText(entry.kind)
	}
	if (entry.state === "paused") {
		return toPausedRefusalText(entry.kind)
	}

	// a Topic that starts on each push, and a skipped slot
	if (topic.slotFrequency === null) {
		return SCAN_CALENDAR_PUSH_REFUSAL_TEXT
	}
	return entry.state === "skipped" ? toSkippedRefusalText(entry.kind) : null
}

/**
 * Returns the request a move sends: the dropped slot by its date and the instant, at the version the calendar read. A
 * move of them all names the device's time zone, which reads the drop, and a move of the one slot names none.
 */
export function toMovePayload({
	entry,
	topic,
	movedTo,
	deviceTimeZone,
}: {
	entry: ScanCalendarEntry
	topic: ScanCalendarTopic
	movedTo: Date
	deviceTimeZone?: string
}): ScheduleChangePayload {
	// the slot by its date, at the version the calendar read
	const slotMove = {
		scheduledSlotDate: entry.scheduledSlotDate ?? "",
		movedTo: movedTo.toISOString(),
		scheduleVersion: topic.scheduleVersion,
	}
	return deviceTimeZone ? { kind: "moveAll", ...slotMove, timeZone: deviceTimeZone } : { kind: "move", ...slotMove }
}

/**
 * Returns an instant at the nearest quarter hour, as a picked time saves.
 */
export function toQuarterHour(instant: Date): Date {
	return new Date(Math.round(instant.getTime() / QUARTER_HOUR_MS) * QUARTER_HOUR_MS)
}

// the schedule a Topic's slots follow, or null for a Topic with none
function toTopicSchedule(topic: ScanCalendarTopic): Omit<ScanSchedule, "scheduleSetAt"> | null {
	// a Topic with no slots, such as an inspection Topic that starts on a push
	if (!topic.slotFrequency) {
		return null
	}

	// its fields, with the frequency its slots follow
	const { scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone, scheduledWeekStart } = topic
	return {
		frequency: topic.slotFrequency,
		scheduledTime,
		scheduledDayOfWeek,
		scheduledWeekOfMonth,
		scheduledTimeZone,
		scheduledWeekStart,
	}
}

// a Topic's moves and skips, as its entries include them
function toTopicScheduleChanges(entries: ScanCalendarEntry[], topicId: string): ScheduledSlotChange[] {
	return entries.flatMap(({ topicId: entryTopicId, scheduledSlotDate, scheduleChange, startsAt }) =>
		entryTopicId === topicId && scheduledSlotDate && scheduleChange
			? [
					{
						kind: scheduleChange.kind,
						scheduledSlotDate,
						movedTo: scheduleChange.kind === "move" ? new Date(startsAt) : null,
					},
				]
			: [],
	)
}
