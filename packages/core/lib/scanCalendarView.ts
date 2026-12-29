// the Scan Calendar's view logic both apps share: the range a date reads, the date a view moves to, the filters,
// and each entry's look

import type { Frequency } from "@carlnotes/contracts/enums"
import type { ScanCalendarEntry, ScanCalendarEntryKind, ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import {
	type CalendarEntryVariant,
	type CalendarEvent,
	type CalendarView,
	toCalendarEntryEnd,
} from "@carlnotes/nightshift/components/calendar"

// the frequencies the Filters menu shows or hides, each with the schedules it covers, so every Topic has one
export const SCAN_CALENDAR_FILTER_FREQUENCIES = ["daily", "weekly", "monthly"] as const
type ScanCalendarFilterFrequency = (typeof SCAN_CALENDAR_FILTER_FREQUENCIES)[number]
const FILTER_FREQUENCY_BY_FREQUENCY: Record<Frequency, ScanCalendarFilterFrequency> = {
	daily: "daily",
	weekdays: "daily",
	weekly: "weekly",
	biweekly: "weekly",
	monthly: "monthly",
}

// the Topics a user cleared in the Filters menu, and the kinds and frequencies shown
export type ScanCalendarFilters = {
	hiddenTopicIds: string[]
	kinds: Record<ScanCalendarEntryKind, boolean> & { skill?: boolean }
	frequencies: Record<ScanCalendarFilterFrequency, boolean>
}
export const SCAN_CALENDAR_NO_FILTERS: ScanCalendarFilters = {
	hiddenTopicIds: [],
	kinds: { scan: true, inspection: true, skill: true },
	frequencies: { daily: true, weekly: true, monthly: true },
}

// each entry state's look
const ENTRY_VARIANT_BY_STATE: Record<ScanCalendarEntry["state"], CalendarEntryVariant> = {
	succeeded: "filled",
	failed: "filled",
	running: "locked",
	scheduled: "outlined",
	retry: "dashed",
	skipped: "struckThrough",
	paused: "outlined",
}

/**
 * Returns the range a date's calendar reads: the weeks from Sunday that hold its month, which cover the Day, the Week
 * and the Month views of any date in it, so moving between views in a month reads nothing new.
 */
export function toScanCalendarRange(date: Date): { from: string; to: string } {
	// the month's first day back to its Sunday, and the next month's first day on to its Sunday
	const monthStart = new Date(date.getFullYear(), date.getMonth(), 1)
	const nextMonthStart = new Date(date.getFullYear(), date.getMonth() + 1, 1)
	const from = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1 - monthStart.getDay())
	const to = new Date(nextMonthStart.getFullYear(), nextMonthStart.getMonth(), 1 + ((7 - nextMonthStart.getDay()) % 7))
	return { from: from.toISOString(), to: to.toISOString() }
}

/**
 * Returns the date a press on previous or next moves a view to: a day, a week, or a month.
 */
export function toPreviousOrNextViewDate(view: CalendarView, date: Date, step: 1 | -1): Date {
	// a month moves to the next month's first, and a day or a week moves by its days
	if (view === "month") {
		return new Date(date.getFullYear(), date.getMonth() + step, 1)
	}
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + (view === "week" ? 7 : 1) * step)
}

/**
 * Returns the entries the filters leave, in time order.
 */
export function toFilteredEntries(
	scanCalendar: ScanCalendarResponse | null,
	filters: ScanCalendarFilters,
): ScanCalendarEntry[] {
	// no read has no entries
	if (!scanCalendar) {
		return []
	}

	// each Topic's frequency: an inspection Topic's is the one its slots follow, none if it starts on each push
	const skillTopics = new Set(scanCalendar.topics.filter((topic) => topic.packageSkill).map((topic) => topic.id))
	const frequencyByTopicId = new Map(
		scanCalendar.topics.map((topic) => [topic.id, topic.inspectionKind ? topic.slotFrequency : topic.frequency]),
	)

	// an entry of a shown kind, of a shown frequency, and of a Topic the user did not clear
	return scanCalendar.entries.filter((entry) => {
		const frequency = frequencyByTopicId.get(entry.topicId)
		const filterFrequency = frequency ? FILTER_FREQUENCY_BY_FREQUENCY[frequency] : null
		const isFrequencyHidden = filterFrequency !== null && !filters.frequencies[filterFrequency]
		// Treat Skills as their own display filter while keeping Scan actions.
		return (
			(skillTopics.has(entry.topicId) ? filters.kinds.skill !== false : filters.kinds[entry.kind]) &&
			!isFrequencyHidden &&
			!filters.hiddenTopicIds.includes(entry.topicId)
		)
	})
}

/**
 * Returns an entry as the calendar draws it: its look, whether it failed, and whether its drawn time has ended. Every
 * entry drags, so a drop of one that cannot move says why. An entry the user dropped shows at its drop while the dialog
 * asks how far the move goes.
 */
export function toCalendarEvent(entry: ScanCalendarEntry, droppedAt: Date | null, now: Date): CalendarEvent {
	const startsAt = droppedAt ?? new Date(entry.startsAt)
	return {
		id: entry.id,
		startsAt,
		variant: ENTRY_VARIANT_BY_STATE[entry.state],
		isFailed: entry.state === "failed",
		isMuted: toCalendarEntryEnd(startsAt) <= now || entry.state === "paused" || entry.state === "skipped",
	}
}
