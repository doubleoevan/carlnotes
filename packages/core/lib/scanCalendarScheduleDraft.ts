// the Scan Calendar's schedule card logic both apps share: the days and times the card offers its next Scheduled Slot,
// and the schedule fields' changes over the card's draft

import type { ScanCalendarEntry, ScanCalendarTopic, TopicSchedulePayload } from "@carlnotes/contracts/scanCalendar"
import { SCHEDULED_SLOT_LOOKBACK_MS } from "@carlnotes/contracts/scanSchedule"
import { DAY_MS, toClockTime, toClockTimeParts } from "@carlnotes/contracts/time"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { toDropDecision } from "./scanCalendarDrops"

// the schedule card's fields as it saves them: the Topic edit's own fields and the time zone they read in
export type ScanCalendarScheduleDraft = Omit<TopicSchedulePayload, "scheduleVersion">

// the card offers its next Scheduled Slot the half hours of a day
const HALF_HOUR_MINUTES = 30

// how many days either side of a slot the card looks for the days its next Scheduled Slot may move to, as far as a
// moved slot can sit from its own date
const NEXT_SCHEDULED_SLOT_DAY_SPAN = SCHEDULED_SLOT_LOOKBACK_MS / DAY_MS

/**
 * Returns the days the schedule card offers a slot's move, on the device, at the slot's time: each day the move rules
 * allow, with the slot's own day first among them in date order.
 */
export function toNextScheduledSlotDays({
	entry,
	topic,
	entries,
	now,
}: {
	entry: ScanCalendarEntry
	topic: ScanCalendarTopic
	entries: ScanCalendarEntry[]
	now: Date
}): Date[] {
	// the slot's time on each day a month either side, kept if a move there is allowed, and the slot's own day
	const startsAt = new Date(entry.startsAt)
	return Array.from({ length: NEXT_SCHEDULED_SLOT_DAY_SPAN * 2 + 1 }, (_, i) => {
		const day = new Date(startsAt)
		day.setDate(startsAt.getDate() + i - NEXT_SCHEDULED_SLOT_DAY_SPAN)
		return day
	}).filter(
		(day) =>
			day.getTime() === startsAt.getTime() ||
			toDropDecision({ entry, topic, entries, movedTo: day, now }).kind !== "refused",
	)
}

/**
 * Returns the times of day the schedule card offers a slot's move, on the device: every half hour, with the slot's own
 * time in its place if it falls between them, as "HH:MM".
 */
export function toNextScheduledSlotTimes(startsAt: Date): string[] {
	// the half hours, and the slot's own time
	const halfHours = Array.from({ length: (24 * 60) / HALF_HOUR_MINUTES }, (_, i) =>
		toClockTime({ hour: Math.floor((i * HALF_HOUR_MINUTES) / 60), minute: (i * HALF_HOUR_MINUTES) % 60 }),
	)
	const scheduledSlotTime = toDeviceClockTime(startsAt)
	return halfHours.includes(scheduledSlotTime) ? halfHours : [...halfHours, scheduledSlotTime].sort()
}

/**
 * Returns a day at a time of day on the device, from the card's day and "HH:MM".
 */
export function toDeviceDayAtTime(day: Date, clockValue: string): Date {
	const { hour, minute } = toClockTimeParts(clockValue)
	return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute)
}

/**
 * Returns an instant's time of day on the device as "HH:MM".
 */
export function toDeviceClockTime(instant: Date): string {
	return toClockTime({ hour: instant.getHours(), minute: instant.getMinutes() })
}

// the schedule card's field values over its draft and each field's change: the week a monthly schedule reads, the
// frequency an inspection Topic runs at, null for a scan Topic, and the time, day and week changes both kinds share
export type ScanCalendarScheduleFieldChanges = {
	scheduledWeekOfMonth: ScanCalendarTopic["scheduledWeekOfMonth"]
	inspectionFrequency: NonNullable<ScanCalendarScheduleDraft["scheduledFrequency"]> | null
	onFrequencyChange: (frequency: ScanCalendarScheduleDraft["frequency"]) => void
	onInspectionFrequencyChange: (
		scheduledFrequency: NonNullable<ScanCalendarScheduleDraft["scheduledFrequency"]>,
	) => void
	changes: {
		onScheduledTimeChange: (scheduledTime: string) => void
		onScheduledDayOfWeekChange: (scheduledDayOfWeek: ScanCalendarScheduleDraft["scheduledDayOfWeek"]) => void
		onScheduledWeekOfMonthChange: (scheduledWeekOfMonth: ScanCalendarTopic["scheduledWeekOfMonth"]) => void
	}
}

/**
 * Returns the schedule card's field values and changes over its draft. An inspection Topic's frequency is monthly if
 * the draft names none.
 */
export function toScanCalendarScheduleFieldChanges({
	topic,
	draft,
	onDraftChange,
}: {
	topic: ScanCalendarTopic
	draft: ScanCalendarScheduleDraft
	onDraftChange: (draft: ScanCalendarScheduleDraft) => void
}): ScanCalendarScheduleFieldChanges {
	return {
		scheduledWeekOfMonth: draft.scheduledWeekOfMonth ?? topic.scheduledWeekOfMonth,
		inspectionFrequency: isInspectionTopic(topic) ? (draft.scheduledFrequency ?? "monthly") : null,
		onFrequencyChange: (frequency) => onDraftChange({ ...draft, frequency }),
		onInspectionFrequencyChange: (scheduledFrequency) => onDraftChange({ ...draft, scheduledFrequency }),
		changes: {
			onScheduledTimeChange: (scheduledTime) => onDraftChange({ ...draft, scheduledTime }),
			onScheduledDayOfWeekChange: (scheduledDayOfWeek) => onDraftChange({ ...draft, scheduledDayOfWeek }),
			onScheduledWeekOfMonthChange: (scheduledWeekOfMonth) => onDraftChange({ ...draft, scheduledWeekOfMonth }),
		},
	}
}
