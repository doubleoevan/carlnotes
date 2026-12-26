import { toDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import {
	daysOfWeek,
	type Frequency,
	type frequencies,
	isDailyFrequency,
	type UnknownCase,
	weeksOfMonth,
} from "@carlnotes/contracts/enums"
import { ADMIN_QUOTA, type InspectionFrequency } from "@carlnotes/contracts/plans"
import { capitalize, toScheduleSentence } from "@carlnotes/contracts/scheduleLabels"
import { toDeviceTimeZoneSchedule } from "@carlnotes/contracts/scheduleSaves"
import { toTimeZoneLabel, UTC_TIME_ZONE } from "@carlnotes/contracts/time"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ReactNode } from "react"
import { toBrewsWord } from "./labels"

// order scheduled scans from the least frequent choice
export const FREQUENCY_OPTIONS = [
	"monthly",
	"biweekly",
	"weekly",
	"weekdays",
	"daily",
] as const satisfies readonly (typeof frequencies)[number][]

// the week select's and the Topic edit's day select's names for a screen reader
export const SCHEDULED_WEEK_LABEL = "Scheduled week"
export const SCHEDULED_DAY_LABEL = "Scheduled day of week"

// which of the month's weekdays a monthly scan or Inspection runs on: First, Second, Third, Fourth, or Last
export const WEEK_OF_MONTH_OPTIONS = weeksOfMonth.map((week) => ({
	value: week,
	label: capitalize(week),
	isDisabled: false,
}))

// each weekday a weekly, biweekly or monthly scan or a scheduled Inspection may start on
export const DAY_OF_WEEK_OPTIONS = daysOfWeek.map((day) => ({
	value: day,
	label: capitalize(day),
	isDisabled: false,
}))

// the day fields a frequency shows beside its time: none, the day, or the week of the month and the day
export type ScheduledDayFields = "none" | "dayOfWeek" | "weekOfMonthAndDayOfWeek"

/**
 * Returns the day fields a scan Topic's frequency shows: the day for a weekly or a biweekly schedule, the week of the
 * month and the day for a monthly one, and none for a daily or a weekdays one.
 */
export function toScheduledDayFields(frequency: Frequency): ScheduledDayFields {
	if (frequency === "weekly" || frequency === "biweekly") {
		return "dayOfWeek"
	}
	return frequency === "monthly" ? "weekOfMonthAndDayOfWeek" : "none"
}

/**
 * Returns the frequency an inspection Topic's Scheduled Slots follow: weekly for a weekly Inspection, and monthly for
 * any other, as an older Topic with no saved frequency reads.
 */
export function toInspectionScheduledSlotFrequency(frequency: InspectionFrequency | undefined): "weekly" | "monthly" {
	return frequency === "weekly" ? "weekly" : "monthly"
}

/**
 * Returns a Topic's schedule read in the device's time zone if it is still in UTC, or in UTC first if it names no time
 * zone as an older api's does.
 */
export function toDeviceTimeZoneTopicSchedule<
	Schedule extends Pick<TopicResponse, "scheduledTime" | "scheduledDayOfWeek" | "scheduledTimeZone">,
>(schedule: Schedule, frequency: Frequency | UnknownCase | null): Schedule & { scheduledTimeZone: string } {
	return toDeviceTimeZoneSchedule({
		schedule: { ...schedule, scheduledTimeZone: schedule.scheduledTimeZone ?? UTC_TIME_ZONE },
		frequency,
		deviceTimeZone: toDeviceTimeZone(),
	})
}

// the time zone the schedule reads in, the device's time zone, and the time zone button's press, which the time zone
// line shows
export type ScheduleTimeZoneLineProps = {
	scheduledTimeZone: string
	deviceTimeZone: string
	onUseDeviceTimeZone: () => void
}

// the schedule card's pause switch, which sits at the right end of the selects' row if it fits, and whether the
// selects show the schedule paused
export type SchedulePauseProps = {
	isPaused?: boolean
	pauseSwitch?: ReactNode
}

/**
 * Returns the line the schedule fields show if the schedule's time zone is not the device's, with the time zone
 * button's label, or null if the two time zones have one name.
 */
export function toScheduleTimeZoneLine({
	scheduledTimeZone,
	deviceTimeZone,
}: {
	scheduledTimeZone: string
	deviceTimeZone: string
}): { text: string; buttonLabel: string } | null {
	// two time zones with one name, such as New York and Detroit, read as the same time zone
	const scheduledTimeZoneLabel = toTimeZoneLabel(scheduledTimeZone, "long")
	const deviceTimeZoneLabel = toTimeZoneLabel(deviceTimeZone, "long")
	if (scheduledTimeZoneLabel === deviceTimeZoneLabel) {
		return null
	}
	return { text: `Times are in ${scheduledTimeZoneLabel}.`, buttonLabel: `Use ${deviceTimeZoneLabel}` }
}

/**
 * Allows a daily schedule when the plan has room or the Topic already occupies a daily slot.
 */
export function hasDailySlotLeft(
	dailyTopicsRemaining: number | undefined,
	topicFrequency: string | undefined,
): boolean {
	return (dailyTopicsRemaining ?? 1) > 0 || isDailyFrequency(topicFrequency ?? "")
}

/**
 * Identifies a frequency that needs another daily Topic slot.
 */
export function isPlanLimitedFrequency({
	frequency,
	hasDailySlot,
}: {
	frequency: string
	hasDailySlot: boolean
}): boolean {
	return !hasDailySlot && isDailyFrequency(frequency)
}

/**
 * Describes the remaining daily Topic allowance in both schedule forms.
 */
export function toDailyTopicQuotaLabel(remaining: number | undefined): string {
	// the allowance before it loads, an admin's, and everyone else's count
	if (remaining === undefined) {
		return "Loading…"
	}
	// distinguish unlimited access from a daily allowance
	if (remaining >= ADMIN_QUOTA) {
		return "Unlimited"
	}
	return `${remaining} daily ${toBrewsWord(remaining)} left`
}

/**
 * Explains the plan's total daily Topic allowance.
 */
export function toDailyTopicQuotaDescription(limit = 0): string {
	return `Your plan gets ${limit} ${limit === 1 ? "pot" : "pots"} daily`
}

/**
 * Returns a Topic's schedule sentence read in the device's time zone if the Topic is still in UTC, or names no time
 * zone as an older api's does: "Daily at 9:00 AM PT".
 */
export function toDeviceScheduleLabel(
	topic: Pick<
		TopicResponse,
		"frequency" | "scheduledTime" | "scheduledDayOfWeek" | "scheduledWeekOfMonth" | "scheduledTimeZone"
	>,
): string {
	return toScheduleSentence(toDeviceTimeZoneTopicSchedule(topic, topic.frequency))
}
