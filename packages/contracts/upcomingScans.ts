// the upcoming starts of a scan Topic's schedule as the sweep will run them, which the calendar shows and counts: the
// slot due now, each later slot, the skipped ones struck through, the daily Scans cutoff's seven day spacing, and the
// starts left before the UTC month turns

import {
	SCHEDULED_SLOT_LOOKBACK_MS,
	type ScanSchedule,
	type ScheduledSlot,
	type ScheduledSlotChange,
	toCurrentScheduledSlot,
	toScheduledSlotPeriod,
	toScheduledSlots,
} from "./scanSchedule"
import { DAY_MS, MINUTE_MS, toNextUtcMonthStart } from "./time"

// how often the sweep runs, so a start the cutoff spaces out waits for the next sweep
const SWEEP_INTERVAL_MS = 15 * MINUTE_MS

// how long after a succeeded Scan a daily Topic past the daily Scans cutoff waits for its next one
export const DAILY_SCANS_CUTOFF_SPACING_MS = 7 * DAY_MS

// one start the calendar shows: a Scheduled Slot's date, null for a start no slot names, the instant it starts, and
// whether it is a scheduled start, the one retry after a failed scheduled Inspection, or a skipped slot
export type UpcomingStart = {
	scheduledSlotDate: string | null
	startsAt: Date
	state: "scheduled" | "retry" | "skipped"
}

/**
 * Returns a scan Topic's upcoming starts inside a range: the slot due now unless its Scan is running, each slot that
 * starts later, and each skipped slot. Past the daily Scans cutoff a daily Topic starts no sooner than seven days after
 * its last succeeded Scan, at the next sweep, until the UTC month turns. The spacing counts from the slot due
 * now, whatever range the read covers.
 */
export function toUpcomingScanStarts({
	schedule,
	scheduleChanges,
	recordedScheduledSlotAts,
	hasRunningScan,
	dailyScansCutoff,
	from,
	to,
	now,
}: {
	schedule: ScanSchedule
	scheduleChanges: ScheduledSlotChange[]
	recordedScheduledSlotAts: Date[]
	hasRunningScan: boolean
	// the start of the Topic's last succeeded Scan, for a daily Topic whose owner is past the daily Scans cutoff
	dailyScansCutoff: { lastSucceededScanAt: Date | null } | null
	from: Date
	to: Date
	now: Date
}): UpcomingStart[] {
	// the slot due now, and the slots saved after the schedule, from the slot due now past the cutoff so the
	// spacing counts from it
	const currentScheduledSlot = hasRunningScan
		? null
		: toCurrentScheduledSlot({ schedule, scheduleChanges, recordedScheduledSlotAts, now })
	const slotsFrom = dailyScansCutoff
		? new Date(Math.min(from.getTime(), now.getTime() - SCHEDULED_SLOT_LOOKBACK_MS))
		: from
	const scheduledSlots = toScheduledSlots({ schedule, scheduleChanges, from: slotsFrom, to }).filter(
		(scheduledSlot) => scheduledSlot.scheduledAt >= schedule.scheduleSetAt,
	)

	// a skipped slot, the slot due now, and a slot still to come
	const upcomingScheduledSlots = scheduledSlots.filter(
		(scheduledSlot) =>
			scheduledSlot.isSkipped ||
			scheduledSlot.startsAt > now ||
			scheduledSlot.scheduledSlotDate === currentScheduledSlot?.scheduledSlotDate,
	)
	if (!dailyScansCutoff) {
		return upcomingScheduledSlots.map(toUpcomingStart)
	}

	// the spaced starts that fall inside the range
	return toCutoffSpacedStarts(schedule, upcomingScheduledSlots, dailyScansCutoff.lastSucceededScanAt, now).filter(
		({ startsAt }) => startsAt >= from && startsAt < to,
	)
}

// the starts of a daily Topic past the daily Scans cutoff: each slot of the UTC month waits seven days after the Scan
// before it, a slot whose day ends first is left out, and the slots of the next month start as scheduled
function toCutoffSpacedStarts(
	schedule: ScanSchedule,
	scheduledSlots: ScheduledSlot[],
	lastSucceededScanAt: Date | null,
	now: Date,
): UpcomingStart[] {
	const nextUtcMonthStartMs = toNextUtcMonthStart(now).getTime()
	let lastScanMs = lastSucceededScanAt?.getTime() ?? null
	return scheduledSlots.flatMap((scheduledSlot) => {
		// a skipped slot, and a slot after the month turns, keep their place
		if (scheduledSlot.isSkipped || scheduledSlot.startsAt.getTime() >= nextUtcMonthStartMs) {
			return [toUpcomingStart(scheduledSlot)]
		}

		// the first sweep seven days after the last Scan, and a slot whose day ends before it
		const earliestMs =
			lastScanMs === null
				? 0
				: Math.ceil((lastScanMs + DAILY_SCANS_CUTOFF_SPACING_MS) / SWEEP_INTERVAL_MS) * SWEEP_INTERVAL_MS
		if (earliestMs >= toScheduledSlotPeriod(schedule, scheduledSlot.startsAt).end.getTime()) {
			return []
		}

		// the slot starts at its time or at that sweep, and the next slot waits seven days after it
		const startsAtMs = Math.max(scheduledSlot.startsAt.getTime(), earliestMs)
		lastScanMs = startsAtMs
		return [{ ...toUpcomingStart(scheduledSlot), startsAt: new Date(startsAtMs) }]
	})
}

/**
 * Returns a Scheduled Slot as the calendar shows it: struck through if skipped, and scheduled if not.
 */
export function toUpcomingStart(scheduledSlot: ScheduledSlot): UpcomingStart {
	return {
		scheduledSlotDate: scheduledSlot.scheduledSlotDate,
		startsAt: scheduledSlot.startsAt,
		state: scheduledSlot.isSkipped ? "skipped" : "scheduled",
	}
}

/**
 * Returns how many of the upcoming starts are left to run before the UTC month turns, a skipped slot left out.
 */
export function toMonthRemainingStartCount(upcomingStarts: UpcomingStart[], now: Date): number {
	const nextUtcMonthStart = toNextUtcMonthStart(now)
	return upcomingStarts.filter(({ state, startsAt }) => state !== "skipped" && startsAt < nextUtcMonthStart).length
}
