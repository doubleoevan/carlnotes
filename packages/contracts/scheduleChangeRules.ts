// the rules of a Schedule Change, read in the Topic's time zone: why a move of one Scheduled Slot is refused, whether
// it may also move them all, and the schedule a move of them all saves

import { daysOfWeek } from "./enums"
import {
	MOVE_PERIOD_KINDS,
	type ScanSchedule,
	type ScheduledSlot,
	type ScheduledSlotChange,
	type ScheduledSlotPeriodKind,
	toScheduledSlotPeriodOfKind,
	toScheduledSlots,
} from "./scanSchedule"
import {
	fromDayNumber,
	toDateString,
	toDayNumber,
	toFirstWeekDay,
	toTimeZoneDateString,
	toWeekOfMonth,
} from "./scheduleDates"
import { MINUTE_MS, toClockTime, toLocalDateTime } from "./time"

// why a move of one slot is refused
export const scheduleChangeRefusals = [
	"otherDay",
	"otherWeek",
	"otherMonth",
	"takenDay",
	"past",
	"offQuarterHour",
	"otherTwoWeeks",
] as const
export type ScheduleChangeRefusal = (typeof scheduleChangeRefusals)[number]

// the local time, day, week and time zone a move of them all saves
export type MovedSchedule = Pick<
	ScanSchedule,
	"scheduledTime" | "scheduledDayOfWeek" | "scheduledWeekOfMonth" | "scheduledTimeZone" | "scheduledWeekStart"
>

// the refusal for a move out of each kind of period
const OUTSIDE_PERIOD_REFUSALS: Record<ScheduledSlotPeriodKind, ScheduleChangeRefusal> = {
	day: "otherDay",
	week: "otherWeek",
	twoWeeks: "otherTwoWeeks",
	month: "otherMonth",
}

// a moved time falls on a quarter hour
export const QUARTER_HOUR_MINUTES = 15

/**
 * Returns why a move of one Scheduled Slot to a new instant is refused, or null if it is allowed. A move stays inside
 * its period: its day for a daily schedule, its Sunday to Saturday week for a weekdays or a weekly one, its two weeks
 * for a biweekly one, and its month for a monthly one. It never lands on a day that holds another of the Topic's
 * slots, or off a quarter hour. A move of the one slot never lands in the past, and a move of them all may.
 */
export function toScheduleChangeRefusal({
	schedule,
	scheduleChanges,
	scheduledSlot,
	movedTo,
	now,
	isMoveAll = false,
}: {
	schedule: Omit<ScanSchedule, "scheduleSetAt">
	scheduleChanges: ScheduledSlotChange[]
	scheduledSlot: Pick<ScheduledSlot, "scheduledSlotDate" | "scheduledAt">
	movedTo: Date
	now: Date
	isMoveAll?: boolean
}): ScheduleChangeRefusal | null {
	// a time off the quarter hour, or one that has passed for a move of the one slot
	if (movedTo.getTime() % (QUARTER_HOUR_MINUTES * MINUTE_MS) !== 0) {
		return "offQuarterHour"
	}
	if (!isMoveAll && movedTo <= now) {
		return "past"
	}

	// a time outside the slot's own period
	const periodKind = MOVE_PERIOD_KINDS[schedule.frequency]
	const { scheduledTimeZone } = schedule
	const period = toScheduledSlotPeriodOfKind(periodKind, scheduledSlot.scheduledAt, schedule)
	if (movedTo < period.start || movedTo >= period.end) {
		return OUTSIDE_PERIOD_REFUSALS[periodKind]
	}

	// a day that holds another of the Topic's slots, where it starts now
	const movedToDate = toTimeZoneDateString(movedTo, scheduledTimeZone)
	const otherScheduledSlots = toScheduledSlots({
		schedule,
		scheduleChanges,
		from: period.start,
		to: period.end,
	}).filter((otherScheduledSlot) => otherScheduledSlot.scheduledSlotDate !== scheduledSlot.scheduledSlotDate)
	const isTakenDay = otherScheduledSlots.some(
		(otherScheduledSlot) => toTimeZoneDateString(otherScheduledSlot.startsAt, scheduledTimeZone) === movedToDate,
	)
	return isTakenDay ? "takenDay" : null
}

/**
 * Returns whether a move of one slot may also be offered as a move of them all. A weekdays slot moved to another day
 * of its week can only be a move of that one, because a weekdays schedule has no day to rewrite.
 */
export function canMoveAllScheduledSlots(
	schedule: Pick<ScanSchedule, "frequency" | "scheduledTimeZone">,
	scheduledSlot: Pick<ScheduledSlot, "scheduledSlotDate">,
	movedTo: Date,
): boolean {
	return (
		schedule.frequency !== "weekdays" ||
		toTimeZoneDateString(movedTo, schedule.scheduledTimeZone) === scheduledSlot.scheduledSlotDate
	)
}

/**
 * Returns the schedule a move of them all saves from a dropped instant, read in the time zone of the device that
 * dropped it: the time for every frequency, the day too for a weekly schedule, and the day and the week of the month
 * for a monthly one. The frequency never changes.
 */
export function toMovedSchedule({
	schedule,
	movedTo,
	timeZone,
}: {
	schedule: Pick<ScanSchedule, "frequency" | "scheduledDayOfWeek" | "scheduledWeekOfMonth" | "scheduledWeekStart">
	movedTo: Date
	timeZone: string
}): MovedSchedule {
	// the dropped instant's local time, date and weekday in the device's time zone
	const wallClock = toLocalDateTime(movedTo, timeZone)
	const scheduledTime = toClockTime(wallClock)
	const droppedDayNumber = toDayNumber(wallClock)
	const droppedDayOfWeek = daysOfWeek[fromDayNumber(droppedDayNumber).weekday] ?? schedule.scheduledDayOfWeek

	// a weekly, biweekly or monthly schedule takes the dropped day, a biweekly one its week, and a monthly one its week
	// of the month
	const isDayRewritten = schedule.frequency !== "daily" && schedule.frequency !== "weekdays"
	return {
		scheduledTime,
		scheduledDayOfWeek: isDayRewritten ? droppedDayOfWeek : schedule.scheduledDayOfWeek,
		scheduledWeekOfMonth:
			schedule.frequency === "monthly" ? toWeekOfMonth(wallClock.day) : schedule.scheduledWeekOfMonth,
		scheduledTimeZone: timeZone,
		scheduledWeekStart:
			schedule.frequency === "biweekly" ? toDateString(toFirstWeekDay(droppedDayNumber)) : schedule.scheduledWeekStart,
	}
}
