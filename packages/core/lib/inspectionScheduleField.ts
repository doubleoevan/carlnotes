// an inspection Topic's schedule field, the same on the web and in the app: its words, the frequencies it lists with
// the owner’s frequency, the week of the month and weekday choices, and the Clipboard's schedule line
import {
	type DayOfWeek,
	daysOfWeek,
	type InspectionKind,
	type ScheduledInspectionFrequency,
	type UnknownCase,
	type WeekOfMonth,
	weeksOfMonth,
} from "@carlnotes/contracts/enums"
import { usesLegacyMonthlySchedule } from "@carlnotes/contracts/inspectionSchedule"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import { capitalize, toTimeLabel } from "./labels"

// both apps use the same frequency choices for new and existing inspections
export type InspectionScheduleFieldProps = {
	frequency?: InspectionFrequency
	onFrequencyChange?: (frequency: ScheduledInspectionFrequency) => void
	// select a time and calendar position
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
	isDisabled?: boolean
	// report schedule changes
	onScheduledTimeChange: (scheduledTime: string) => void
	onScheduledDayOfWeekChange: (scheduledDayOfWeek: DayOfWeek) => void
	onScheduledWeekOfMonthChange: (scheduledWeekOfMonth: WeekOfMonth) => void
}

// the field's words: its label, which names the frequency select too, and the week and day selects' names for a
// screen reader
export const INSPECTION_SCHEDULE_COPY = {
	frequencyLabel: "Frequency",
	weekLabel: "Scheduled week",
	dayLabel: "Scheduled day",
} as const

// older previews omit the frequency and show the monthly schedule
export const INSPECTION_FREQUENCY_OPTIONS = [{ value: "monthly", label: "Monthly", isDisabled: false }]
const WEEKLY_OPTION = { value: "weekly", label: "Weekly", isDisabled: false }

/** Lists the available schedules, including Weekly when the owner's plan allows it. */
export function toInspectionFrequencyOptions(
	frequency: InspectionFrequency,
	canChangeFrequency = false,
): typeof INSPECTION_FREQUENCY_OPTIONS {
	// offer monthly and weekly schedules when editable
	if (canChangeFrequency) {
		return [...INSPECTION_FREQUENCY_OPTIONS, WEEKLY_OPTION]
	}
	// restrict a fixed schedule to its frequency
	if (frequency === "monthly") {
		return INSPECTION_FREQUENCY_OPTIONS
	}
	return frequency === "weekly" ? [WEEKLY_OPTION] : [{ value: frequency, label: "On push", isDisabled: false }]
}

// which of the month's weekdays a monthly Inspection starts on: First, Second, Third, or Last
export const INSPECTION_WEEK_OPTIONS = weeksOfMonth.map((week) => ({
	value: week,
	label: capitalize(week),
	isDisabled: false,
}))

// each weekday a monthly Inspection may start on
export const INSPECTION_DAY_OPTIONS = daysOfWeek.map((day) => ({
	value: day,
	label: capitalize(day),
	isDisabled: false,
}))

/**
 * Returns the Clipboard's schedule line, as "Monthly on the first Monday at 9:00 AM UTC". A weekday or week this release
 * does not know leaves the day out, and a kind it does not know has no line.
 */
export function toInspectionScheduleLabel({
	frequency,
	inspectionKind,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth = "first",
}: {
	frequency?: InspectionFrequency
	inspectionKind: InspectionKind | UnknownCase
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek | UnknownCase
	scheduledWeekOfMonth?: WeekOfMonth | UnknownCase
}): string | null {
	// a kind this release does not know has no line
	if (inspectionKind === "unknown") {
		return null
	}

	// a monthly kind names the month's weekday, and any other its days apart
	const time = `${toTimeLabel(scheduledTime)} UTC`
	if (frequency === "push") {
		return "On push to the default branch"
	}
	// format weekly schedules with an optional day
	if (frequency === "weekly") {
		return scheduledDayOfWeek === "unknown"
			? `Weekly at ${time}`
			: `Weekly on ${capitalize(scheduledDayOfWeek)} at ${time}`
	}
	// handle the default interval
	if (!frequency && !usesLegacyMonthlySchedule(inspectionKind)) {
		return `Every ${INSPECTION_KINDS[inspectionKind].frequencyDays} days at ${time}`
	}
	// format the monthly position
	return scheduledDayOfWeek === "unknown" || scheduledWeekOfMonth === "unknown"
		? `Monthly at ${time}`
		: `Monthly on the ${scheduledWeekOfMonth} ${capitalize(scheduledDayOfWeek)} at ${time}`
}
