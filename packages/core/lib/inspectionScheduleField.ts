// an inspection Topic's schedule field, the same on the web and in the app: its words, the frequencies it lists with
// Monthly the one to pick, the week of the month and weekday choices, and the Clipboard's schedule line
import {
	type DayOfWeek,
	daysOfWeek,
	type InspectionKind,
	type UnknownCase,
	type WeekOfMonth,
	weeksOfMonth,
} from "@carlnotes/contracts/enums"
import { isMonthlyKind } from "@carlnotes/contracts/inspectionSchedule"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { capitalize, toTimeLabel } from "./labels"

// the field's words: its label, which names the frequency select too, and the week and day selects' names for a
// screen reader
export const INSPECTION_SCHEDULE_COPY = {
	frequencyLabel: "Frequency",
	weekLabel: "Scheduled week",
	dayLabel: "Scheduled day",
} as const

// the frequencies the field lists: Monthly, and the frequencies still to come, which can't be picked
export const INSPECTION_MONTHLY_FREQUENCY = "monthly"
export const INSPECTION_FREQUENCY_OPTIONS = [
	{ value: "daily", label: "Daily (soon)", isDisabled: true },
	{ value: "weekly", label: "Weekly (soon)", isDisabled: true },
	{ value: INSPECTION_MONTHLY_FREQUENCY, label: "Monthly", isDisabled: false },
]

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
	inspectionKind,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth = "first",
}: {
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
	if (!isMonthlyKind(inspectionKind)) {
		return `Every ${INSPECTION_KINDS[inspectionKind].frequencyDays} days at ${time}`
	}
	return scheduledDayOfWeek === "unknown" || scheduledWeekOfMonth === "unknown"
		? `Monthly at ${time}`
		: `Monthly on the ${scheduledWeekOfMonth} ${capitalize(scheduledDayOfWeek)} at ${time}`
}
