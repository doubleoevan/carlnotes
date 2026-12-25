// the dates a schedule counts in, read in the Topic's time zone: a date as a count of days since 1970, the Sunday of
// its week, a biweekly schedule's week start, a monthly schedule's weekday of the month, and a date's `YYYY-MM-DD` form

import { type DayOfWeek, daysOfWeek, type WeekOfMonth, weeksOfMonth } from "./enums"
import { DAY_MS, type LocalDateTime, toLocalDateTime, toUtcDay } from "./time"

// the Sunday a biweekly schedule with no stored week start counts from, January 4, 1970
const DEFAULT_WEEK_START_DAY = 3

/**
 * Returns the week of the month a day of the month falls in: the 1st to the 7th are the first, the 8th to the 14th
 * the second, the 15th to the 21st the third, the 22nd to the 28th the fourth, and the 29th to the 31st the last.
 */
export function toWeekOfMonth(dayOfMonth: number): WeekOfMonth {
	return weeksOfMonth[Math.min(Math.floor((dayOfMonth - 1) / 7), weeksOfMonth.length - 1)] ?? "last"
}

/**
 * Returns an instant's date in a time zone as `YYYY-MM-DD`, the form a Scheduled Slot's date takes.
 */
export function toTimeZoneDateString(instant: Date, timeZone: string): string {
	return toDateString(toDayNumber(toLocalDateTime(instant, timeZone)))
}

/**
 * Returns the day of a month a monthly schedule's weekday falls on. The month counts from 1.
 */
export function toScheduledDayOfMonth({
	year,
	month,
	scheduledDayOfWeek,
	scheduledWeekOfMonth,
}: {
	year: number
	month: number
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
}): number {
	// the scheduled weekday's number, and the month's last day
	const weekday = daysOfWeek.indexOf(scheduledDayOfWeek)
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()

	// the last one counts back from the month's last day
	if (scheduledWeekOfMonth === "last") {
		const lastWeekday = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay()
		return lastDay - ((lastWeekday - weekday + 7) % 7)
	}

	// the first to the fourth count on from the month's first one
	const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
	return 1 + ((weekday - firstWeekday + 7) % 7) + 7 * weeksOfMonth.indexOf(scheduledWeekOfMonth)
}

/**
 * Returns a date as a count of days since 1970, so dates add and compare as numbers. A month past 12 rolls into the
 * next year.
 */
export function toDayNumber({ year, month, day }: Pick<LocalDateTime, "year" | "month" | "day">): number {
	return Date.UTC(year, month - 1, day) / DAY_MS
}

/**
 * Returns a count of days since 1970 as its date and weekday, with Sunday as 0.
 */
export function fromDayNumber(dayNumber: number): { year: number; month: number; day: number; weekday: number } {
	const date = new Date(dayNumber * DAY_MS)
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		weekday: date.getUTCDay(),
	}
}

/**
 * Returns the Sunday of the week that holds a date, as a count of days since 1970.
 */
export function toFirstWeekDay(dayNumber: number): number {
	return dayNumber - fromDayNumber(dayNumber).weekday
}

/**
 * Returns a biweekly schedule's week start as a count of days since 1970, or the default Sunday for none.
 */
export function toWeekStartDay(scheduledWeekStart: string | null): number {
	return scheduledWeekStart ? Date.parse(`${scheduledWeekStart}T00:00:00Z`) / DAY_MS : DEFAULT_WEEK_START_DAY
}

/**
 * Returns a count of days since 1970 as `YYYY-MM-DD`.
 */
export function toDateString(dayNumber: number): string {
	return toUtcDay(new Date(dayNumber * DAY_MS))
}
