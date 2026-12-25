// the schedule a save stores: a schedule still in UTC read in the device's time zone, and a biweekly schedule's week
// start

import { type DayOfWeek, daysOfWeek, type Frequency, type UnknownCase } from "./enums"
import type { ScanSchedule } from "./scanSchedule"
import { fromDayNumber, toDateString, toDayNumber, toFirstWeekDay } from "./scheduleDates"
import { DAY_MS, toClockTime, toClockTimeParts, toInstantFromLocalTime, toLocalDateTime, UTC_TIME_ZONE } from "./time"

// the schedule fields a device reads in its own time zone
type DeviceTimeZoneScheduleFields = {
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek | UnknownCase
	scheduledTimeZone: string
}

/**
 * Returns a schedule still in UTC read in the device's time zone at the same instant today: 17:00 UTC reads as 9:00 in
 * America/Los_Angeles in winter, and a weekly day moves with a time that crosses midnight. A weekdays, biweekly or
 * monthly schedule whose time crosses midnight keeps UTC, because its days or its weeks would change. Any other
 * schedule, and any schedule on a device in UTC, returns as it is.
 */
export function toDeviceTimeZoneSchedule<Schedule extends DeviceTimeZoneScheduleFields>({
	schedule,
	frequency,
	deviceTimeZone,
	now = new Date(),
}: {
	schedule: Schedule
	frequency: Frequency | UnknownCase | null
	deviceTimeZone: string
	now?: Date
}): Schedule {
	// a schedule in its own time zone, or a device in UTC, has nothing to read
	if (schedule.scheduledTimeZone !== UTC_TIME_ZONE || deviceTimeZone === UTC_TIME_ZONE) {
		return schedule
	}

	// today's slot in UTC on the device's local time, and the days it crosses
	const { hour, minute } = toClockTimeParts(schedule.scheduledTime)
	const utcDayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
	const deviceDate = toLocalDateTime(new Date(utcDayMs + hour * 60 * 60_000 + minute * 60_000), deviceTimeZone)
	const dayShift = Math.round((Date.UTC(deviceDate.year, deviceDate.month - 1, deviceDate.day) - utcDayMs) / DAY_MS)
	if (dayShift !== 0 && (frequency === "weekdays" || frequency === "biweekly" || frequency === "monthly")) {
		return schedule
	}

	// the device's time, its day for a weekly schedule, and its time zone
	const dayIndex = daysOfWeek.indexOf(schedule.scheduledDayOfWeek as DayOfWeek)
	const scheduledDayOfWeek = dayIndex < 0 ? schedule.scheduledDayOfWeek : daysOfWeek[(dayIndex + dayShift + 7) % 7]
	return {
		...schedule,
		scheduledTime: toClockTime(deviceDate),
		scheduledDayOfWeek,
		scheduledTimeZone: deviceTimeZone,
	}
}

/**
 * Returns the Sunday, as `YYYY-MM-DD`, of the week that holds a weekly schedule's first slot at or after an instant,
 * read in the schedule's time zone. A save that sets a biweekly schedule runs every other week from it.
 */
export function toFirstScheduledWeekStart({
	scheduledTime,
	scheduledDayOfWeek,
	scheduledTimeZone,
	now,
}: Pick<ScanSchedule, "scheduledTime" | "scheduledDayOfWeek" | "scheduledTimeZone"> & { now: Date }): string {
	// this week's slot, or next week's once it has passed
	const today = toDayNumber(toLocalDateTime(now, scheduledTimeZone))
	const firstWeekDay = toFirstWeekDay(today)
	const { hour, minute } = toClockTimeParts(scheduledTime)
	const scheduledSlotDay = firstWeekDay + daysOfWeek.indexOf(scheduledDayOfWeek)
	const scheduledSlotAt = toInstantFromLocalTime(
		{ ...fromDayNumber(scheduledSlotDay), hour, minute },
		scheduledTimeZone,
	)
	return toDateString(scheduledSlotAt >= now ? firstWeekDay : firstWeekDay + 7)
}

/**
 * Returns the week start a schedule save stores: the week of the first slot at or after the save for a save that sets
 * a biweekly schedule or changes its day, the Topic's own week start for one that keeps both, and null for any other
 * frequency.
 */
export function toSavedWeekStart({
	topic,
	schedule,
	now,
}: {
	topic: Pick<ScanSchedule, "frequency" | "scheduledDayOfWeek" | "scheduledWeekStart">
	schedule: Pick<ScanSchedule, "frequency" | "scheduledTime" | "scheduledDayOfWeek" | "scheduledTimeZone">
	now: Date
}): string | null {
	// only a biweekly schedule has a week start
	if (schedule.frequency !== "biweekly") {
		return null
	}

	// a save that keeps biweekly and its day keeps its weeks
	const isSameWeeks =
		topic.frequency === "biweekly" &&
		topic.scheduledDayOfWeek === schedule.scheduledDayOfWeek &&
		topic.scheduledWeekStart !== null
	return isSameWeeks ? topic.scheduledWeekStart : toFirstScheduledWeekStart({ ...schedule, now })
}
