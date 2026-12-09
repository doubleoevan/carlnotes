import { inspectionFrequency, isEnterprisePlan, type Plan } from "./plans"
// an inspection Topic's schedule and estimate: when its next scheduled Inspection is due, how many scheduled
// Inspections the rest of a UTC month holds, and what one Inspection is estimated to cost

import { type DayOfWeek, daysOfWeek, type InspectionKind, type WeekOfMonth } from "./enums"
import {
	INSPECTION_KINDS,
	type InspectionStatus,
	type InspectionTrigger,
	MIN_INSPECTION_ESTIMATE_CENTS,
	type SucceededInspectionCost,
	toDefaultInspectionEstimateCents,
} from "./inspections"
import { DAY_MS } from "./time"

// an inspection kind scheduled this many days apart or more has one scheduled Inspection a UTC month
const MONTHLY_FREQUENCY_DAYS = 28

// how long after a failed scheduled Inspection started it is started once more
const SCHEDULED_RETRY_MS = DAY_MS

// how many weeks after a month's first scheduled weekday the first, second, and third ones fall
const WEEKS_AFTER_FIRST = { first: 0, second: 1, third: 2 } as const

// one of a Topic's Inspections as the schedule reads it
export type ScheduledInspectionHistoryRow = { trigger: InspectionTrigger; status: InspectionStatus; startedAt: Date }

// the time of day, HH:MM or HH:MM:SS in UTC, the weekday, and which of that weekday's days in a UTC month a monthly kind
// starts on
export type InspectionSchedule = {
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
}

// a Topic's kind, its schedule, and its Inspections, newest first, with the moment the schedule is read at
export type InspectionScheduleOptions = {
	plan?: Plan
	hasInstallation?: boolean
	inspectionKind: InspectionKind
	schedule: InspectionSchedule
	inspectionHistory: ScheduledInspectionHistoryRow[]
	now: Date
}

/**
 * Returns when the Topic's next scheduled Inspection is due: for a monthly kind, the scheduled week's weekday of a UTC
 * month at the scheduled time after its last Inspection started, whatever started it, in a month with no scheduled
 * Inspection yet, and for any other kind its frequencyDays after that start. A failed scheduled Inspection that was
 * not itself a retry is due again a day after it started. A Topic with no Inspection is due at once.
 */
export function toNextScheduledInspectionAt({
	plan,
	hasInstallation = false,
	inspectionKind,
	schedule,
	inspectionHistory,
}: Omit<InspectionScheduleOptions, "now">): Date {
	// a Topic with no Inspection is due at once
	const [latestInspection, previousInspection] = inspectionHistory
	if (!latestInspection) {
		return new Date(0)
	}

	// Calendar frequency belongs to the billing owner. A manual start cannot erase the next weekly slot.
	if (plan && isEnterprisePlan(plan)) {
		const frequency = inspectionFrequency(plan, inspectionKind, hasInstallation)
		if (frequency === "push") {
			return new Date(8_640_000_000_000_000)
		}
		if (frequency === "weekly") {
			return nextWeeklyInspection(inspectionHistory, schedule)
		}
	}

	// the kind's frequency, and when the latest Inspection started
	const frequencyMs = INSPECTION_KINDS[inspectionKind].frequencyDays * DAY_MS
	const startedMs = latestInspection.startedAt.getTime()

	// a failed scheduled Inspection is started once more a day later, unless it was that retry itself
	const isRetry =
		previousInspection !== undefined &&
		isFailedScheduled(previousInspection) &&
		(isMonthlyKind(inspectionKind)
			? startedMs < toNextMonthlyScheduledMoment(previousInspection.startedAt.getTime(), schedule).getTime()
			: startedMs - previousInspection.startedAt.getTime() < frequencyMs)
	if (isFailedScheduled(latestInspection) && !isRetry) {
		return new Date(startedMs + SCHEDULED_RETRY_MS)
	}

	// any other Inspection, and a failed retry, wait for the kind's days, or for the next scheduled weekday of a month
	// that has no scheduled Inspection yet
	if (!isMonthlyKind(inspectionKind)) {
		return new Date(startedMs + frequencyMs)
	}
	const nextMoment = toNextMonthlyScheduledMoment(startedMs, schedule)
	return hasScheduledInspectionInMonth(inspectionHistory, nextMoment)
		? toNextMonthlyScheduledMoment(nextMoment.getTime(), schedule)
		: nextMoment
}

/**
 * Returns the moment a monthly kind's scheduled Inspection of a UTC month is due: the month's first, second, third, or
 * last scheduled weekday at the scheduled time, in UTC.
 */
export function toMonthlyScheduledMoment({
	year,
	month,
	schedule,
}: {
	year: number
	month: number
	schedule: InspectionSchedule
}): Date {
	// the scheduled time's hours and minutes, and the scheduled weekday's number
	const [hours = 0, minutes = 0] = schedule.scheduledTime.split(":").map(Number)
	const weekday = daysOfWeek.indexOf(schedule.scheduledDayOfWeek)

	// the last one counts back from the month's last day
	if (schedule.scheduledWeekOfMonth === "last") {
		const lastDate = new Date(Date.UTC(year, month + 1, 0))
		const daysBeforeLast = (lastDate.getUTCDay() - weekday + 7) % 7
		return new Date(Date.UTC(year, month, lastDate.getUTCDate() - daysBeforeLast, hours, minutes))
	}

	// the first, second, or third one counts on from the month's 1st
	const daysAfterFirst = (weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7
	const weeksAfterFirst = WEEKS_AFTER_FIRST[schedule.scheduledWeekOfMonth]
	return new Date(Date.UTC(year, month, 1 + daysAfterFirst + 7 * weeksAfterFirst, hours, minutes))
}

// the first monthly scheduled moment after a moment: the one of its own month, or else the next month's
function toNextMonthlyScheduledMoment(afterMs: number, schedule: InspectionSchedule): Date {
	const after = new Date(afterMs)
	const year = after.getUTCFullYear()
	const month = after.getUTCMonth()
	const monthMoment = toMonthlyScheduledMoment({ year, month, schedule })
	return monthMoment.getTime() > afterMs ? monthMoment : toMonthlyScheduledMoment({ year, month: month + 1, schedule })
}

/**
 * Whether a kind is scheduled once a UTC month, on the scheduled week's weekday.
 */
export function isMonthlyKind(inspectionKind: InspectionKind): boolean {
	return INSPECTION_KINDS[inspectionKind].frequencyDays >= MONTHLY_FREQUENCY_DAYS
}

/**
 * Whether a kind scheduled monthly already has its scheduled Inspection of this UTC month: one that started this month
 * and succeeded or is under way. A failed one leaves the month open.
 */
export function hasMonthlyScheduledInspection({
	plan,
	hasInstallation = false,
	inspectionKind,
	inspectionHistory,
	now,
}: InspectionScheduleOptions): boolean {
	// a kind scheduled more often than monthly is never held to one a month
	if (
		plan && isEnterprisePlan(plan)
			? inspectionFrequency(plan, inspectionKind, hasInstallation) !== "monthly"
			: !isMonthlyKind(inspectionKind)
	) {
		return false
	}

	// a scheduled Inspection that started this UTC month and did not fail
	return hasScheduledInspectionInMonth(inspectionHistory, now)
}

/**
 * Returns how many scheduled Inspections the Topic still has before the UTC month ends: 0 or 1 for a kind scheduled
 * monthly, such as Performance.
 */
export function toScheduledInspectionCount(scheduleOptions: InspectionScheduleOptions): number {
	// a month that already has its scheduled Inspection holds no other
	if (hasMonthlyScheduledInspection(scheduleOptions)) {
		return 0
	}

	// a Topic next due after the month ends has none left in it
	const { inspectionKind, now } = scheduleOptions
	const nextMonthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
	const nextDueMs = toNextScheduledInspectionAt(scheduleOptions).getTime()
	if (nextDueMs >= nextMonthStartMs) {
		return 0
	}

	// Use the calendar for weekly forecasts, including a due retry and month boundaries.
	const { plan, schedule } = scheduleOptions
	if (
		plan &&
		isEnterprisePlan(plan) &&
		inspectionFrequency(plan, inspectionKind, !!scheduleOptions.hasInstallation) === "weekly"
	) {
		const after = Math.max(now.getTime(), nextDueMs)
		const following = weeklyMoment(after, schedule)
		return 1 + Math.max(0, Math.ceil((nextMonthStartMs - following) / (7 * DAY_MS)))
	}

	// a monthly kind has one, and a kind scheduled more often has one for each of its days left in the month
	if (isMonthlyKind(inspectionKind)) {
		return 1
	}
	const frequencyDays = INSPECTION_KINDS[inspectionKind].frequencyDays
	return 1 + Math.floor((nextMonthStartMs - 1 - Math.max(nextDueMs, now.getTime())) / (frequencyDays * DAY_MS))
}

/**
 * Returns a Topic's inspection estimate in cents for the measured size it reads: the kind's default for that size,
 * scaled by how its last succeeded Inspections, each with its podcast episode and topic video, cost against the default
 * for the size each read. It is rounded up to a cent and never under the minimum, and a Topic with none has the default.
 */
export function toInspectionEstimateCents({
	inspectionKind,
	succeededInspectionCosts,
	inspectableBytes,
}: {
	inspectionKind: InspectionKind
	succeededInspectionCosts: SucceededInspectionCost[]
	inspectableBytes: number
}): number {
	// a Topic with no succeeded Inspection is estimated at the default for its size
	const defaultCents = toDefaultInspectionEstimateCents(inspectionKind, inspectableBytes)
	if (succeededInspectionCosts.length === 0) {
		return defaultCents
	}

	// each succeeded Inspection's total against the default for the size it read, averaged, scales the default
	const costRatioSum = succeededInspectionCosts.reduce(
		(sum, succeededInspection) =>
			sum +
			(succeededInspection.totalCostDollars * 100) /
				toDefaultInspectionEstimateCents(inspectionKind, succeededInspection.inspectableBytes),
		0,
	)
	const scaledCents = Number(((defaultCents * costRatioSum) / succeededInspectionCosts.length).toFixed(4))
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(scaledCents))
}

// whether a scheduled Inspection that succeeded or is under way started in a moment's UTC month
function hasScheduledInspectionInMonth(inspectionHistory: ScheduledInspectionHistoryRow[], moment: Date): boolean {
	return inspectionHistory.some(
		(inspection) =>
			inspection.trigger === "scheduled" &&
			inspection.status !== "failed" &&
			inspection.startedAt.getUTCFullYear() === moment.getUTCFullYear() &&
			inspection.startedAt.getUTCMonth() === moment.getUTCMonth(),
	)
}

// whether an Inspection is a scheduled one that failed
function isFailedScheduled(inspection: ScheduledInspectionHistoryRow): boolean {
	return inspection.trigger === "scheduled" && inspection.status === "failed"
}

// The first selected UTC weekday and time strictly after the previous start.
function weeklyMoment(after: number, schedule: InspectionSchedule): number {
	const date = new Date(after)
	const [hours = 0, minutes = 0] = schedule.scheduledTime.split(":").map(Number)
	const days = (daysOfWeek.indexOf(schedule.scheduledDayOfWeek) - date.getUTCDay() + 7) % 7
	const slot = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days, hours, minutes)
	return slot > after ? slot : slot + 7 * DAY_MS
}

// Retry at most once per scheduled slot. Ignore interleaved manual starts for retry identity.
function nextWeeklyInspection(history: ScheduledInspectionHistoryRow[], schedule: InspectionSchedule): Date {
	const [latest, previous] = history.filter((entry) => entry.trigger === "scheduled")
	const anchor = latest ?? history[0]
	if (!anchor) {
		return new Date(0)
	}
	const start = anchor.startedAt.getTime()
	const retried =
		previous && isFailedScheduled(previous) && start < weeklyMoment(previous.startedAt.getTime(), schedule)
	if (latest && isFailedScheduled(latest) && !retried) {
		return new Date(start + SCHEDULED_RETRY_MS)
	}
	return new Date(weeklyMoment(start, schedule))
}
