// the schedule's words: a clock time, an instant's clock time, a time with its time zone, the schedule sentence, a
// calendar Topic's schedule sentence, and a capitalized word
import { type TopicFrequency, UNKNOWN_CASE, type UnknownCase, type WeekOfMonth } from "./enums"
import type { ScanCalendarTopic } from "./scanCalendar"
import { toClockTimeParts, toTimeZoneLabel } from "./time"
import type { TopicDetails } from "./topics"

// each frequency's name in copy
const FREQUENCY_LABELS: Record<TopicFrequency, string> = {
	daily: "Daily",
	weekdays: "Weekdays",
	weekly: "Weekly",
	biweekly: "Every 2 weeks",
	monthly: "Monthly",
	push: "On push",
}

/**
 * Returns a frequency's name in copy: "Daily", "Weekdays", "Weekly", "Every 2 weeks", "Monthly", or "On push".
 */
export function toFrequencyLabel(frequency: TopicFrequency): string {
	return FREQUENCY_LABELS[frequency]
}

/**
 * Returns a 12-hour label from a "HH:MM" 24-hour time, the hour unpadded the way a clock reads it: "9:00 AM".
 */
export function toTwelveHourTimeLabel(time: string): string {
	const { hour, minute } = toClockTimeParts(time)
	return toInstantTimeLabel(new Date(2000, 0, 1, hour, minute))
}

/**
 * Returns an instant's 12-hour clock time on the device, the hour unpadded: "2:00 PM".
 */
export function toInstantTimeLabel(instant: Date): string {
	return instant.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
}

/**
 * Returns a schedule's time with the short name of its time zone, "9:00 AM PT", or the time alone for a schedule that
 * names no time zone.
 */
export function toScheduledTimeWithTimeZoneLabel(scheduledTime: string, scheduledTimeZone?: string): string {
	const time = toTwelveHourTimeLabel(scheduledTime)
	return scheduledTimeZone ? `${time} ${toTimeZoneLabel(scheduledTimeZone, "short")}` : time
}

/**
 * Returns the schedule sentence for a topic's frequency, time, day, week of the month, and time zone: "Daily at 9:00 AM
 * PT", "Weekly on Monday at 9:00 AM UTC", "Every 2 weeks on Monday at 9:00 AM PT", "Monthly on the second Wednesday at
 * 9:00 AM PT", or "On push" for an inspection Topic that starts on each push.
 */
export function toScheduleSentence({
	frequency,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth = "first",
	scheduledTimeZone,
}: {
	frequency: TopicFrequency | UnknownCase
	scheduledTime: string
	scheduledDayOfWeek: TopicDetails["scheduledDayOfWeek"]
	scheduledWeekOfMonth?: WeekOfMonth | UnknownCase
	scheduledTimeZone?: string
}): string {
	// a start on each push has no time
	if (frequency === "push") {
		return PUSH_SCHEDULE_SENTENCE
	}
	const time = toScheduledTimeWithTimeZoneLabel(scheduledTime, scheduledTimeZone)
	// an unknown frequency names the time alone
	if (frequency === UNKNOWN_CASE) {
		return `Scheduled at ${time}`
	}

	// weekly and every 2 weeks name the day, capitalized for display, and leave it off for an unknown day
	if (frequency === "weekly" || frequency === "biweekly") {
		const frequencyLabel = toFrequencyLabel(frequency)
		return scheduledDayOfWeek === UNKNOWN_CASE
			? `${frequencyLabel} at ${time}`
			: `${frequencyLabel} on ${capitalize(scheduledDayOfWeek)} at ${time}`
	}

	// monthly names its week of the month and its day, both left off if either is unknown
	if (frequency === "monthly") {
		return scheduledDayOfWeek === UNKNOWN_CASE || scheduledWeekOfMonth === UNKNOWN_CASE
			? `Monthly at ${time}`
			: `Monthly on the ${scheduledWeekOfMonth} ${capitalize(scheduledDayOfWeek)} at ${time}`
	}
	return `${toFrequencyLabel(frequency)} at ${time}`
}

// the schedule sentence of an inspection Topic that starts on each push
export const PUSH_SCHEDULE_SENTENCE = FREQUENCY_LABELS.push

/**
 * Returns a calendar Topic's schedule sentence: "Daily at 9:00 AM PT", or "On push" for an inspection Topic with no
 * slots.
 */
export function toScanCalendarScheduleSentence(
	topic: Pick<
		ScanCalendarTopic,
		"slotFrequency" | "scheduledTime" | "scheduledDayOfWeek" | "scheduledWeekOfMonth" | "scheduledTimeZone"
	>,
): string {
	return toScheduleSentence({ ...topic, frequency: topic.slotFrequency ?? "push" })
}

/**
 * Returns a word with its first letter capitalized, for display.
 */
export function capitalize(word: string): string {
	return word.charAt(0).toUpperCase() + word.slice(1)
}
