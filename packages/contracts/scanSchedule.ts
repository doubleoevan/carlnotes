// the one home of a Topic's schedule rules, read in the Topic's time zone: the Scheduled Slots a schedule names, the
// period each slot belongs to, and the slot the sweep starts

import { type DayOfWeek, daysOfWeek, type Frequency, type ScheduledSlotChangeKind, type WeekOfMonth } from "./enums"
import {
	fromDayNumber,
	toDateString,
	toDayNumber,
	toFirstWeekDay,
	toScheduledDayOfMonth,
	toWeekStartDay,
} from "./scheduleDates"
import { DAY_MS, toClockTimeParts, toInstantFromLocalTime, toLocalDateTime } from "./time"

// a scan Topic's schedule: its rule, its local time as HH:MM or HH:MM:SS, its time zone, and its last save
export type ScanSchedule = {
	frequency: Frequency
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
	scheduledTimeZone: string
	// the Sunday of a week a biweekly schedule runs in, as YYYY-MM-DD, or null
	scheduledWeekStart: string | null
	scheduleSetAt: Date
}

// a move or a skip of one Scheduled Slot, named by the slot's date in the Topic's time zone
export type ScheduledSlotChange = { kind: ScheduledSlotChangeKind; scheduledSlotDate: string; movedTo: Date | null }

// one Scheduled Slot: its date in the Topic's time zone, the instant the schedule names, the instant it starts, and
// whether a Schedule Change moved or skipped it
export type ScheduledSlot = {
	scheduledSlotDate: string
	scheduledAt: Date
	startsAt: Date
	isMoved: boolean
	isSkipped: boolean
}

// the start and the end of a slot's day, week or month
export type ScheduledSlotPeriod = { start: Date; end: Date }

// the time zone and the biweekly week start a period is read with
type ScheduledSlotPeriodSchedule = Pick<ScanSchedule, "scheduledTimeZone" | "scheduledWeekStart">

// the day, week, two weeks or month a frequency counts one slot in, and the one a slot may move inside
export type ScheduledSlotPeriodKind = "day" | "week" | "twoWeeks" | "month"
const SCHEDULED_SLOT_PERIOD_KINDS: Record<Frequency, ScheduledSlotPeriodKind> = {
	daily: "day",
	weekdays: "day",
	weekly: "week",
	biweekly: "twoWeeks",
	monthly: "month",
}
export const MOVE_PERIOD_KINDS: Record<Frequency, ScheduledSlotPeriodKind> = {
	daily: "day",
	weekdays: "week",
	weekly: "week",
	biweekly: "twoWeeks",
	monthly: "month",
}

// the most days a period of each kind holds, which is how far a moved slot can sit from its own date
const MAX_DAYS_BY_PERIOD_KIND: Record<ScheduledSlotPeriodKind, number> = { day: 1, week: 7, twoWeeks: 14, month: 31 }

// how far a slot can sit from now and still be due, or from its own date once moved: the longest period, a month,
// and a day. The sweep looks at most this far back for the slot due now
export const SCHEDULED_SLOT_LOOKBACK_MS = (MAX_DAYS_BY_PERIOD_KIND.month + 1) * DAY_MS

// how far ahead the next slot is looked for: three months, so a skipped month still finds the one after
export const SCHEDULED_SLOT_LOOKAHEAD_MS = 93 * DAY_MS

/**
 * Returns the schedule of any Topic from its row. An inspection Topic keeps its week of the month on its repository,
 * and a scan Topic keeps it on the Topic.
 */
export function toScanSchedule(
	topic: ScanSchedule,
	inspectionRepository?: Pick<ScanSchedule, "scheduledWeekOfMonth"> | null,
): ScanSchedule {
	const { frequency, scheduledTime, scheduledDayOfWeek, scheduledTimeZone, scheduledWeekStart, scheduleSetAt } = topic
	const scheduledWeekOfMonth = inspectionRepository?.scheduledWeekOfMonth ?? topic.scheduledWeekOfMonth
	return {
		frequency,
		scheduledTime,
		scheduledDayOfWeek,
		scheduledWeekOfMonth,
		scheduledTimeZone,
		scheduledWeekStart,
		scheduleSetAt,
	}
}

/**
 * Returns each Scheduled Slot that starts inside a range, earliest first, with its moves and skips applied. A skipped
 * slot is included and marked, and a slot moved into the range from a date outside it is included.
 */
export function toScheduledSlots({
	schedule,
	scheduleChanges,
	from,
	to,
}: {
	schedule: Omit<ScanSchedule, "scheduleSetAt">
	scheduleChanges: ScheduledSlotChange[]
	from: Date
	to: Date
}): ScheduledSlot[] {
	// the dates a slot could fall on: the range, and as many days either side as a slot can move
	const { scheduledTimeZone } = schedule
	const paddingDays = MAX_DAYS_BY_PERIOD_KIND[MOVE_PERIOD_KINDS[schedule.frequency]]
	const firstDay = toDayNumber(toLocalDateTime(from, scheduledTimeZone)) - paddingDays
	const lastDay = toDayNumber(toLocalDateTime(to, scheduledTimeZone)) + paddingDays

	// the slot of each date the rule names, with its change, kept if it starts inside the range
	const { hour, minute } = toClockTimeParts(schedule.scheduledTime)
	const scheduleChangesByDate = new Map(scheduleChanges.map((change) => [change.scheduledSlotDate, change]))
	const scheduledSlots: ScheduledSlot[] = []
	for (let dayNumber = firstDay; dayNumber <= lastDay; dayNumber++) {
		// a date the rule names no slot on
		if (!isScheduledSlotDay(schedule, dayNumber)) {
			continue
		}

		// the slot's scheduled instant, and the instant a move sends it to
		const scheduledSlotDate = toDateString(dayNumber)
		const scheduledAt = toInstantFromLocalTime({ ...fromDayNumber(dayNumber), hour, minute }, scheduledTimeZone)
		const scheduleChange = scheduleChangesByDate.get(scheduledSlotDate)
		const movedTo = scheduleChange?.kind === "move" ? scheduleChange.movedTo : null
		const startsAt = movedTo ?? scheduledAt

		// a slot that starts outside the range is left out
		if (startsAt < from || startsAt >= to) {
			continue
		}
		scheduledSlots.push({
			scheduledSlotDate,
			scheduledAt,
			startsAt,
			isMoved: movedTo !== null,
			isSkipped: scheduleChange?.kind === "skip",
		})
	}
	return scheduledSlots.sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime())
}

/**
 * Returns the period that holds an instant: its day for a daily or a weekdays schedule, its Sunday to Saturday week
 * for a weekly one, its two weeks from the week start for a biweekly one, and its month for a monthly one, in the
 * schedule's time zone. A scheduled Scan records the period of its slot.
 */
export function toScheduledSlotPeriod(
	schedule: Pick<ScanSchedule, "frequency" | "scheduledTimeZone" | "scheduledWeekStart">,
	instant: Date,
): ScheduledSlotPeriod {
	return toScheduledSlotPeriodOfKind(SCHEDULED_SLOT_PERIOD_KINDS[schedule.frequency], instant, schedule)
}

/**
 * Returns the Scheduled Slot the sweep starts now, or null. A slot qualifies once it has started, if it is not
 * skipped, if the schedule was saved no later than its scheduled time, if the period that holds its start has not
 * ended, and if no completed scheduled Scan recorded a slot in its own period. A manual Scan and a Topic's first Scan
 * record no slot.
 */
export function toCurrentScheduledSlot({
	schedule,
	scheduleChanges,
	recordedScheduledSlotAts,
	now,
}: {
	schedule: ScanSchedule
	scheduleChanges: ScheduledSlotChange[]
	recordedScheduledSlotAts: Date[]
	now: Date
}): ScheduledSlot | null {
	// the slots that started in the last period and a day
	const lookbackDays = MAX_DAYS_BY_PERIOD_KIND[MOVE_PERIOD_KINDS[schedule.frequency]] + 1
	const from = new Date(now.getTime() - lookbackDays * DAY_MS)
	const scheduledSlots = toScheduledSlots({ schedule, scheduleChanges, from, to: new Date(now.getTime() + 1) })

	// the first one that is still due a Scan
	const periodKind = SCHEDULED_SLOT_PERIOD_KINDS[schedule.frequency]
	const { scheduleSetAt } = schedule
	return (
		scheduledSlots.find((scheduledSlot) => {
			// a skipped slot, a slot before the last save, and a slot whose period has ended
			if (scheduledSlot.isSkipped || scheduledSlot.scheduledAt < scheduleSetAt) {
				return false
			}
			if (now >= toScheduledSlotPeriodOfKind(periodKind, scheduledSlot.startsAt, schedule).end) {
				return false
			}

			// a slot whose own period a scheduled Scan already recorded
			const ownPeriod = toScheduledSlotPeriodOfKind(periodKind, scheduledSlot.scheduledAt, schedule)
			return !recordedScheduledSlotAts.some(
				(spentScheduledSlotAt) => spentScheduledSlotAt >= ownPeriod.start && spentScheduledSlotAt < ownPeriod.end,
			)
		}) ?? null
	)
}

// whether a schedule names a slot on a date
function isScheduledSlotDay(schedule: Omit<ScanSchedule, "scheduleSetAt">, dayNumber: number): boolean {
	// the date's parts, against each frequency's rule
	const { year, month, day, weekday } = fromDayNumber(dayNumber)
	switch (schedule.frequency) {
		case "daily":
			return true
		case "weekdays":
			return weekday >= 1 && weekday <= 5
		// a weekly one on its day
		case "weekly":
			return weekday === daysOfWeek.indexOf(schedule.scheduledDayOfWeek)
		// a biweekly one on its day of every other week from its week start
		case "biweekly":
			return (
				weekday === daysOfWeek.indexOf(schedule.scheduledDayOfWeek) &&
				(dayNumber - weekday - toWeekStartDay(schedule.scheduledWeekStart)) % 14 === 0
			)
		// a monthly one on its day of its week of the month
		case "monthly":
			return day === toScheduledDayOfMonth({ year, month, ...schedule })
	}
}

/**
 * Returns the period of a kind that holds an instant, from midnight to midnight in the time zone.
 */
export function toScheduledSlotPeriodOfKind(
	periodKind: ScheduledSlotPeriodKind,
	instant: Date,
	schedule: ScheduledSlotPeriodSchedule,
): ScheduledSlotPeriod {
	// the instant's date, and the first date of its week and of its two weeks counted from the week start
	const timeZone = schedule.scheduledTimeZone
	const wallClock = toLocalDateTime(instant, timeZone)
	const dayNumber = toDayNumber(wallClock)
	const firstWeekDay = toFirstWeekDay(dayNumber)
	const weeksFromStart = (((firstWeekDay - toWeekStartDay(schedule.scheduledWeekStart)) % 14) + 14) % 14
	const firstTwoWeeksDay = firstWeekDay - weeksFromStart

	// the dates that open and close the period
	const periodDays: Record<ScheduledSlotPeriodKind, [number, number]> = {
		day: [dayNumber, dayNumber + 1],
		week: [firstWeekDay, firstWeekDay + 7],
		twoWeeks: [firstTwoWeeksDay, firstTwoWeeksDay + 14],
		month: [toDayNumber({ ...wallClock, day: 1 }), toDayNumber({ ...wallClock, month: wallClock.month + 1, day: 1 })],
	}
	const [firstDay, endDay] = periodDays[periodKind]

	// each date's midnight in the time zone
	const toMidnight = (midnightDay: number): Date =>
		toInstantFromLocalTime({ ...fromDayNumber(midnightDay), hour: 0, minute: 0 }, timeZone)
	return { start: toMidnight(firstDay), end: toMidnight(endDay) }
}
