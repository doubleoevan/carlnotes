// an inspection Topic's schedule: when its next scheduled Inspection is due, how many scheduled Inspections the rest of
// a UTC month holds, and its upcoming starts with the retry

import type { DayOfWeek, InspectionKind, ScheduledInspectionFrequency, WeekOfMonth } from "./enums"
import { INSPECTION_KINDS, type InspectionStatus, type InspectionTrigger } from "./inspections"
import { type InspectionFrequency, inspectionOwnerFrequency, type Plan } from "./plans"
import {
	SCHEDULED_SLOT_LOOKAHEAD_MS,
	type ScanSchedule,
	type ScheduledSlotChange,
	toScheduledSlots,
} from "./scanSchedule"
import { toTimeZoneDateString } from "./scheduleDates"
import { DAY_MS, toNextUtcMonthStart, UTC_TIME_ZONE } from "./time"
import { toUpcomingStart, type UpcomingStart } from "./upcomingScans"

// an inspection kind scheduled this many days apart or more has one scheduled Inspection a UTC month
const MONTHLY_FREQUENCY_DAYS = 28

// how long after a failed scheduled Inspection started it is started once more
const SCHEDULED_RETRY_MS = DAY_MS

// how many lookahead windows the next slot is searched in: five of 93 days reach past the year that skips can cover
const NEXT_SCHEDULED_SLOT_WINDOW_COUNT = 5

// one of a Topic's Inspections as the schedule reads it
export type ScheduledInspectionHistoryRow = { trigger: InspectionTrigger; status: InspectionStatus; startedAt: Date }

// the time of day as HH:MM or HH:MM:SS, the weekday, which of that weekday's days in a month a monthly kind starts on,
// and the time zone all of them are read in, UTC if the schedule names none
export type InspectionSchedule = {
	scheduledFrequency?: ScheduledInspectionFrequency | null
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
	scheduledTimeZone?: string
}

// a Topic's kind, its schedule, its moves and skips, and its Inspections, newest first, with the moment the schedule
// is read at
export type InspectionScheduleOptions = {
	plan?: Plan
	isOwnerAdmin?: boolean
	hasInstallation?: boolean
	inspectionKind: InspectionKind
	schedule: InspectionSchedule

	// the moves and skips of its Scheduled Slots, none if it has none
	scheduleResumedAt?: Date | null
	scheduleChanges?: ScheduledSlotChange[]
	inspectionHistory: ScheduledInspectionHistoryRow[]
	now: Date
}

/**
 * Returns the frequency an inspection Topic's schedule runs at, or undefined for a schedule read with no plan and no
 * saved choice, which keeps its kind's interval of days unless the kind is monthly.
 */
export function effectiveInspectionFrequency({
	plan,
	isOwnerAdmin,
	inspectionKind,
	hasInstallation,
	schedule,
}: Pick<InspectionScheduleOptions, "plan" | "isOwnerAdmin" | "inspectionKind" | "hasInstallation" | "schedule">):
	| InspectionFrequency
	| undefined {
	if (!plan && !schedule.scheduledFrequency) {
		return usesLegacyMonthlySchedule(inspectionKind) ? "monthly" : undefined
	}
	return inspectionOwnerFrequency(
		plan ?? "unknown",
		inspectionKind,
		!!hasInstallation,
		schedule.scheduledFrequency,
		isOwnerAdmin,
	)
}

/**
 * Returns an inspection Topic's schedule as its Scheduled Slots read it, or null for a Topic that starts on a push or
 * after its kind's days, which has no Scheduled Slots.
 */
export function toInspectionScanSchedule(
	options: Pick<InspectionScheduleOptions, "plan" | "inspectionKind" | "hasInstallation"> & {
		schedule: InspectionSchedule & { scheduleSetAt: Date }
	},
): ScanSchedule | null {
	// only a weekly or a monthly Inspection has slots
	const frequency = effectiveInspectionFrequency(options)
	if (frequency !== "weekly" && frequency !== "monthly") {
		return null
	}
	return { ...toScheduledSlotSchedule(options.schedule, frequency), scheduleSetAt: options.schedule.scheduleSetAt }
}

// an inspection schedule as its Scheduled Slots read it at a weekly or a monthly frequency: in UTC if it names no
// time zone, and with no biweekly week start
function toScheduledSlotSchedule(
	schedule: InspectionSchedule,
	frequency: "weekly" | "monthly",
): Omit<ScanSchedule, "scheduleSetAt"> {
	const { scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone } = schedule
	return {
		frequency,
		scheduledTime,
		scheduledDayOfWeek,
		scheduledWeekOfMonth,
		scheduledTimeZone: scheduledTimeZone ?? UTC_TIME_ZONE,
		scheduledWeekStart: null,
	}
}

/** Returns the next scheduled start in UTC, including one retry after a failed scheduled inspection. */
export function toNextScheduledInspectionAt(options: Omit<InspectionScheduleOptions, "now">): Date {
	// Discard missed starts and retries without inventing a successful Inspection.
	const scheduleResumedAt = options.scheduleResumedAt
	if (
		scheduleResumedAt &&
		!options.inspectionHistory.some(
			(inspection) => inspection.trigger === "scheduled" && inspection.startedAt > scheduleResumedAt,
		)
	) {
		const inspectionFrequency = effectiveInspectionFrequency(options)
		if (inspectionFrequency === "weekly" || inspectionFrequency === "monthly") {
			return new Date(
				toNextScheduledMs(
					scheduleResumedAt.getTime(),
					inspectionFrequency,
					options.schedule,
					options.scheduleChanges ?? [],
				),
			)
		}
	}

	return toNextScheduledInspectionFromHistory(options)
}

function toNextScheduledInspectionFromHistory(options: Omit<InspectionScheduleOptions, "now">): Date {
	// a Topic with no Inspection is due at once
	const { inspectionKind, schedule, inspectionHistory } = options
	const [latestInspection, previousInspection] = inspectionHistory
	if (!latestInspection) {
		return new Date(0)
	}

	// a manual start cannot erase the next weekly slot
	const frequency = effectiveInspectionFrequency(options)
	const scheduleChanges = options.scheduleChanges ?? []
	if (frequency === "push") {
		return new Date(8_640_000_000_000_000)
	}
	if (frequency === "weekly") {
		return nextWeeklyInspection(inspectionHistory, schedule, scheduleChanges)
	}

	// the kind's frequency, and when the latest Inspection started
	const frequencyMs = INSPECTION_KINDS[inspectionKind].frequencyDays * DAY_MS
	const startedMs = latestInspection.startedAt.getTime()

	// a failed scheduled Inspection is started once more a day later, unless it was that retry itself
	const isRetry =
		previousInspection !== undefined &&
		isFailedScheduled(previousInspection) &&
		(frequency === "monthly"
			? startedMs < toNextScheduledMs(previousInspection.startedAt.getTime(), "monthly", schedule, scheduleChanges)
			: startedMs - previousInspection.startedAt.getTime() < frequencyMs)

	// the retry, a day after the failed start
	if (isFailedScheduled(latestInspection) && !isRetry) {
		return new Date(startedMs + SCHEDULED_RETRY_MS)
	}

	// any other Inspection, and a failed retry, wait for the kind's days, or for the next scheduled weekday of a month
	// that has no scheduled Inspection yet
	if (frequency !== "monthly") {
		return new Date(startedMs + frequencyMs)
	}
	const nextMomentMs = toNextScheduledMs(startedMs, "monthly", schedule, scheduleChanges)
	return new Date(
		hasScheduledInspectionInMonth(inspectionHistory, new Date(nextMomentMs), schedule)
			? toNextScheduledMs(nextMomentMs, "monthly", schedule, scheduleChanges)
			: nextMomentMs,
	)
}

/**
 * Returns an inspection Topic's upcoming starts inside a range: the one retry after a failed scheduled Inspection, the
 * next scheduled start and each one after it, and the skipped slots of a weekly or a monthly schedule. A Topic that
 * starts on a push has none.
 */
export function toUpcomingInspectionStarts(
	options: InspectionScheduleOptions & { from: Date; to: Date },
): UpcomingStart[] {
	// a Topic that starts on a push has no scheduled start
	const frequency = effectiveInspectionFrequency(options)
	if (frequency === "push") {
		return []
	}

	// the next start, now for a Topic with no Inspection yet, and whether it retries the latest scheduled Inspection
	const { inspectionKind, inspectionHistory, schedule, from, to, now } = options
	const nextAtMs = toNextScheduledInspectionAt(options).getTime()
	const nextStartMs = nextAtMs === 0 ? now.getTime() : nextAtMs
	const latestScheduledInspection = inspectionHistory.find((inspection) => inspection.trigger === "scheduled")

	// the retry, if the next start is one and falls inside the range
	const isRetry =
		latestScheduledInspection?.status === "failed" &&
		nextStartMs === latestScheduledInspection.startedAt.getTime() + SCHEDULED_RETRY_MS
	const retryStarts: UpcomingStart[] =
		isRetry && nextStartMs >= from.getTime() && nextStartMs < to.getTime()
			? [{ scheduledSlotDate: null, startsAt: new Date(nextStartMs), state: "retry" }]
			: []

	// a weekly or a monthly schedule's slots from the next start on, after a retry, and its skipped slots
	if (frequency === "weekly" || frequency === "monthly") {
		const scheduledSlots = toScheduledSlots({
			schedule: toScheduledSlotSchedule(schedule, frequency),
			scheduleChanges: options.scheduleChanges ?? [],
			from,
			to,
		})
		const firstScheduledSlotMs = isRetry ? nextStartMs + 1 : nextStartMs
		const scheduledSlotStarts = scheduledSlots
			.filter((scheduledSlot) => scheduledSlot.isSkipped || scheduledSlot.startsAt.getTime() >= firstScheduledSlotMs)
			.map(toUpcomingStart)
		return [...retryStarts, ...scheduledSlotStarts].sort(
			(left, right) => left.startsAt.getTime() - right.startsAt.getTime(),
		)
	}

	// any other kind starts every number of its days after the next start
	const frequencyMs = INSPECTION_KINDS[inspectionKind].frequencyDays * DAY_MS
	const intervalStarts: UpcomingStart[] = []

	// after a retry, the next one waits the kind's days from it
	const firstStartMs = nextStartMs + (isRetry ? frequencyMs : 0)
	for (let startsAtMs = firstStartMs; startsAtMs < to.getTime(); startsAtMs += frequencyMs) {
		// a start before the range is left out
		if (startsAtMs >= from.getTime()) {
			intervalStarts.push({ scheduledSlotDate: null, startsAt: new Date(startsAtMs), state: "scheduled" })
		}
	}
	return [...retryStarts, ...intervalStarts]
}

// the first scheduled moment of a weekly or monthly schedule after a moment, with its moves applied and its skips left
// out, in milliseconds. Skips reach at most a year ahead, so the lookahead windows that follow the moment always find
// one. If none does, the last window's end is returned
function toNextScheduledMs(
	afterMs: number,
	frequency: "weekly" | "monthly",
	schedule: InspectionSchedule,
	scheduleChanges: ScheduledSlotChange[],
): number {
	// each window in turn, until one holds a slot that is not skipped
	const scheduledSlotSchedule = toScheduledSlotSchedule(schedule, frequency)
	const searchStartMs = afterMs + 1
	for (let windowIndex = 0; windowIndex < NEXT_SCHEDULED_SLOT_WINDOW_COUNT; windowIndex++) {
		const windowStartMs = searchStartMs + windowIndex * SCHEDULED_SLOT_LOOKAHEAD_MS
		const scheduledSlots = toScheduledSlots({
			schedule: scheduledSlotSchedule,
			scheduleChanges,
			from: new Date(windowStartMs),
			to: new Date(windowStartMs + SCHEDULED_SLOT_LOOKAHEAD_MS),
		})
		const nextSlot = scheduledSlots.find((scheduledSlot) => !scheduledSlot.isSkipped)
		if (nextSlot) {
			return nextSlot.startsAt.getTime()
		}
	}
	return searchStartMs + NEXT_SCHEDULED_SLOT_WINDOW_COUNT * SCHEDULED_SLOT_LOOKAHEAD_MS
}

/**
 * Whether an older Topic without a saved schedule or plan follows the monthly calendar.
 */
export function usesLegacyMonthlySchedule(inspectionKind: InspectionKind): boolean {
	return INSPECTION_KINDS[inspectionKind].frequencyDays >= MONTHLY_FREQUENCY_DAYS
}

/**
 * Whether a monthly Topic has a successful or running scheduled inspection this UTC month.
 */
export function hasReachedMonthlyInspectionLimit(options: InspectionScheduleOptions): boolean {
	return (
		effectiveInspectionFrequency(options) === "monthly" &&
		hasScheduledInspectionInMonth(options.inspectionHistory, options.now, options.schedule)
	)
}

/**
 * Returns how many scheduled Inspections the Topic still has before the UTC month ends.
 */
export function toScheduledInspectionCount(scheduleOptions: InspectionScheduleOptions): number {
	// a Topic that starts on a push, or a month that already has its scheduled Inspection, holds no scheduled one
	if (effectiveInspectionFrequency(scheduleOptions) === "push" || hasReachedMonthlyInspectionLimit(scheduleOptions)) {
		return 0
	}

	// a Topic next due after the month ends has none left in it
	const { inspectionKind, now } = scheduleOptions
	const nextMonthStartMs = toNextUtcMonthStart(now).getTime()
	const nextDueMs = toNextScheduledInspectionAt(scheduleOptions).getTime()
	if (nextDueMs >= nextMonthStartMs) {
		return 0
	}

	// a weekly kind has the next one due and each later slot before the month ends, a skipped one left out
	const { schedule } = scheduleOptions
	const frequency = effectiveInspectionFrequency(scheduleOptions)
	if (frequency === "weekly") {
		const laterScheduledSlots = toScheduledSlots({
			schedule: toScheduledSlotSchedule(schedule, frequency),
			scheduleChanges: scheduleOptions.scheduleChanges ?? [],
			from: new Date(Math.max(now.getTime(), nextDueMs) + 1),
			to: new Date(nextMonthStartMs),
		})
		return 1 + laterScheduledSlots.filter((scheduledSlot) => !scheduledSlot.isSkipped).length
	}

	// a monthly kind has one, and a kind scheduled more often has one for each of its days left in the month
	if (frequency === "monthly") {
		return 1
	}
	const frequencyDays = INSPECTION_KINDS[inspectionKind].frequencyDays
	return 1 + Math.floor((nextMonthStartMs - 1 - Math.max(nextDueMs, now.getTime())) / (frequencyDays * DAY_MS))
}

// whether a scheduled Inspection that succeeded or is under way started in a moment's month, in the schedule's time
// zone
function hasScheduledInspectionInMonth(
	inspectionHistory: ScheduledInspectionHistoryRow[],
	moment: Date,
	schedule: InspectionSchedule,
): boolean {
	const timeZone = schedule.scheduledTimeZone ?? UTC_TIME_ZONE
	const month = toTimeZoneDateString(moment, timeZone).slice(0, 7)
	return inspectionHistory.some(
		(inspection) =>
			inspection.trigger === "scheduled" &&
			inspection.status !== "failed" &&
			toTimeZoneDateString(inspection.startedAt, timeZone).slice(0, 7) === month,
	)
}

// whether an Inspection is a scheduled one that failed
function isFailedScheduled(inspection: ScheduledInspectionHistoryRow): boolean {
	return inspection.trigger === "scheduled" && inspection.status === "failed"
}

// Retry at most once per scheduled slot. Ignore interleaved manual starts for retry identity.
function nextWeeklyInspection(
	history: ScheduledInspectionHistoryRow[],
	schedule: InspectionSchedule,
	scheduleChanges: ScheduledSlotChange[],
): Date {
	// a Topic with no Inspection is due now
	const [latest, previous] = history.filter((entry) => entry.trigger === "scheduled")
	const anchor = latest ?? history[0]
	if (!anchor) {
		return new Date(0)
	}

	// a failed scheduled Inspection is retried a day later, unless it was that retry itself
	const start = anchor.startedAt.getTime()
	const retried =
		previous &&
		isFailedScheduled(previous) &&
		start < toNextScheduledMs(previous.startedAt.getTime(), "weekly", schedule, scheduleChanges)
	if (latest && isFailedScheduled(latest) && !retried) {
		return new Date(start + SCHEDULED_RETRY_MS)
	}

	// otherwise the next weekly slot that is not skipped
	return new Date(toNextScheduledMs(start, "weekly", schedule, scheduleChanges))
}
