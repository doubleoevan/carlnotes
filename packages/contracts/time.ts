// time units, time limits, the jittered backoff wait that every module shares, the time of day a schedule names as
// HH:MM, and local time in a time zone
import { z } from "zod"

// the time of day a Scan or a scheduled Inspection runs, as HH:MM
export const scheduledTimePayload = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM")

// one minute, one hour, and one day in milliseconds
export const MINUTE_MS = 60 * 1000
export const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS

/**
 * Whether a moment falls on a Saturday or a Sunday in UTC.
 */
export function isUtcWeekend(moment: Date): boolean {
	const utcDay = moment.getUTCDay()
	return utcDay === 0 || utcDay === 6
}

// the work to wait for, how long to wait, and the error to reject with once the time limit passes
export type WithTimeLimitOptions<Result> = { work: Promise<Result>; timeLimitMs: number; toError: () => Error }

/**
 * Returns the work's result, or rejects with the error toError builds once the time limit passes first.
 */
export async function withTimeLimit<Result>({
	work,
	timeLimitMs,
	toError,
}: WithTimeLimitOptions<Result>): Promise<Result> {
	// the time limit, which rejects once it passes
	let timeLimitTimer: ReturnType<typeof setTimeout> | undefined
	const timeLimit = new Promise<never>((_resolve, reject) => {
		timeLimitTimer = setTimeout(() => reject(toError()), timeLimitMs)
	})

	// the work's result, or the time limit's rejection, whichever comes first
	try {
		return await Promise.race([work, timeLimit])
	} finally {
		clearTimeout(timeLimitTimer)
	}
}

/**
 * Returns whether the work finished within the time limit. The timer stops either way, so it never keeps the process
 * alive, and a rejection of the work itself still throws.
 */
export async function isDoneWithin(work: Promise<unknown>, timeLimitMs: number): Promise<boolean> {
	// the error that marks the time limit, told apart from the work's own
	const timeLimitError = new Error(`the work did not finish within ${timeLimitMs} ms`)
	try {
		await withTimeLimit({ work, timeLimitMs, toError: () => timeLimitError })
		return true
	} catch (error) {
		// the time limit passing first reads as false
		if (error === timeLimitError) {
			return false
		}
		throw error
	}
}

// the first wait, how many times it doubles, the longest wait before the jitter, unlimited if unset, and the random
// source, which a test sets
type JitteredBackoffOptions = {
	firstWaitMs: number
	doublingCount: number
	maximumWaitMs?: number
	random?: () => number
}

/**
 * Returns a backoff wait: the first wait doubled the given number of times up to the longest wait, then scaled by a
 * random 50 to 100 percent and rounded to a whole millisecond, so retries that failed together spread apart.
 */
export function toJitteredBackoffMs({
	firstWaitMs,
	doublingCount,
	maximumWaitMs = Number.POSITIVE_INFINITY,
	random = Math.random,
}: JitteredBackoffOptions): number {
	const backoffMs = Math.min(firstWaitMs * 2 ** doublingCount, maximumWaitMs)
	return Math.round(backoffMs * (0.5 + random() / 2))
}

/**
 * Returns a time's UTC day as its ISO date.
 */
export function toUtcDay(moment: Date): string {
	return moment.toISOString().slice(0, 10)
}

// the format of a full UTC date, such as January 30, 2027
const FULL_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
	month: "long",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
})

/**
 * Returns a time's UTC day written out, as in January 30, 2027.
 */
export function toUtcDateText(moment: Date): string {
	return FULL_DATE_FORMAT.format(moment)
}

/**
 * Returns the last completed UTC day before now, yesterday's ISO date.
 */
export function toLastCompletedUtcDay(now: Date = new Date()): string {
	return toUtcDay(new Date(now.getTime() - DAY_MS))
}

/**
 * Returns the UTC month a time falls in as `YYYY-MM`.
 */
export function toUtcMonth(moment: Date): string {
	return moment.toISOString().slice(0, 7)
}

/**
 * Returns the start of the UTC month after the one that holds the moment.
 */
export function toNextUtcMonthStart(moment: Date): Date {
	return new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth() + 1, 1))
}

// a time of day as its hour and minute
export type ClockTimeParts = { hour: number; minute: number }

/**
 * Returns a time of day as HH:MM: 9:05 is "09:05".
 */
export function toClockTime({ hour, minute }: ClockTimeParts): string {
	return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

/**
 * Returns the hour and the minute of a time written as HH:MM or HH:MM:SS, with a missing part as 0.
 */
export function toClockTimeParts(clockTime: string): ClockTimeParts {
	const [hour = 0, minute = 0] = clockTime.split(":").map(Number)
	return { hour, minute }
}

// the time zone a schedule saved before time zones were stored reads in
export const UTC_TIME_ZONE = "UTC"

// a local date and time in a time zone. The month counts from 1
export type LocalDateTime = { year: number; month: number; day: number; hour: number; minute: number }

// one local time formatter for each time zone, built once. A time zone's id is matched without case, as Intl reads it,
// so a client's spelling cannot grow the map
const localDateTimeFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * Returns an instant's local date and time in a time zone, to the minute.
 */
export function toLocalDateTime(instant: Date, timeZone: string): LocalDateTime {
	// the formatter for the time zone, built once
	const formatterKey = timeZone.toLowerCase()
	let formatter = localDateTimeFormatters.get(formatterKey)
	if (!formatter) {
		formatter = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
		})
		localDateTimeFormatters.set(formatterKey, formatter)
	}

	// each part as a number, and an hour of 24 as midnight on an engine that writes it so
	const parts = new Map(formatter.formatToParts(instant).map((part) => [part.type, Number(part.value)]))
	return {
		year: parts.get("year") ?? 0,
		month: parts.get("month") ?? 1,
		day: parts.get("day") ?? 1,
		hour: (parts.get("hour") ?? 0) % 24,
		minute: parts.get("minute") ?? 0,
	}
}

/**
 * Returns the instant a local date and time names in a time zone. A time the clocks skip takes the offset from
 * before the change, so 2:30 AM reads as 3:30 AM, and a time the clocks repeat takes the first of the two, as RFC
 * 5545 does.
 */
export function toInstantFromLocalTime(wallClock: LocalDateTime, timeZone: string): Date {
	// the local time read as UTC, and the time zone's offsets a day before and a day after, which bracket a change
	const { year, month, day, hour, minute } = wallClock
	const wallClockMs = Date.UTC(year, month - 1, day, hour, minute)
	const offsetBeforeMs = toTimeZoneOffsetMs(wallClockMs - DAY_MS, timeZone)
	const offsetAfterMs = toTimeZoneOffsetMs(wallClockMs + DAY_MS, timeZone)

	// the earlier instant that reads back as the local time, or the offset before a change the time falls inside
	for (const offsetMs of [offsetBeforeMs, offsetAfterMs]) {
		if (toTimeZoneOffsetMs(wallClockMs - offsetMs, timeZone) === offsetMs) {
			return new Date(wallClockMs - offsetMs)
		}
	}
	return new Date(wallClockMs - offsetBeforeMs)
}

/**
 * Returns the instant an ISO date at a whole hour names in a time zone. An hour of 24 is the next day's midnight.
 */
export function toTimeZoneDateInstant(date: string, hour: number, timeZone: string): Date {
	const [year = 0, month = 1, day = 1] = date.split("-").map(Number)
	return toInstantFromLocalTime({ year, month, day, hour, minute: 0 }, timeZone)
}

// how far ahead of UTC a time zone's local time is at an instant, in milliseconds
function toTimeZoneOffsetMs(instantMs: number, timeZone: string): number {
	const wallClock = toLocalDateTime(new Date(instantMs), timeZone)
	const wallClockMs = Date.UTC(wallClock.year, wallClock.month - 1, wallClock.day, wallClock.hour, wallClock.minute)
	return wallClockMs - Math.floor(instantMs / MINUTE_MS) * MINUTE_MS
}

/**
 * Returns a time zone's name, short ("PT") or long ("Pacific Time"), with UTC as itself. A runtime that lacks the
 * generic names gets the specific one ("PST"), and a time zone the runtime does not know gets its IANA id.
 */
export function toTimeZoneLabel(timeZone: string, style: "short" | "long", at: Date = new Date()): string {
	if (timeZone === UTC_TIME_ZONE || timeZone === "Etc/UTC") {
		return UTC_TIME_ZONE
	}

	// the generic name first, then the specific one
	const timeZoneNames = style === "short" ? (["shortGeneric", "short"] as const) : (["longGeneric", "long"] as const)
	for (const timeZoneName of timeZoneNames) {
		try {
			const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName }).formatToParts(at)
			const label = parts.find((part) => part.type === "timeZoneName")?.value

			// a style that writes no name falls through to the next
			if (label) {
				return label
			}
		} catch {
			// this runtime lacks the name style or the time zone, so the next one is tried
		}
	}
	return timeZone
}

/**
 * Returns whether a string is a time zone this runtime knows by its IANA id.
 */
export function isTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone })
		return true
	} catch {
		return false
	}
}

// a time zone a client sends, by its IANA id
export const timeZonePayload = z.string().max(64).refine(isTimeZone, "expected an IANA time zone")
