// an inspection Topic's schedule field, the same on the web and in the app: its words, the frequencies it lists with
// the owner’s frequency, the week of the month and weekday choices, and the Clipboard's schedule line

import type {
	DayOfWeek,
	InspectionKind,
	ScheduledInspectionFrequency,
	UnknownCase,
	WeekOfMonth,
} from "@carlnotes/contracts/enums"
import { usesLegacyMonthlySchedule } from "@carlnotes/contracts/inspectionSchedule"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import {
	PUSH_SCHEDULE_SENTENCE,
	toScheduledTimeWithTimeZoneLabel,
	toScheduleSentence,
} from "@carlnotes/contracts/scheduleLabels"
import { UTC_TIME_ZONE } from "@carlnotes/contracts/time"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	SCHEDULED_WEEK_LABEL,
	type SchedulePauseProps,
	type ScheduleTimeZoneLineProps,
	toDeviceTimeZoneTopicSchedule,
	toInspectionScheduledSlotFrequency,
} from "./topicSchedule"

// both apps use the same frequency choices for new and existing inspections: the frequency, its change, and whether
// the select offers Weekly, which the owner's plan allows, and On push, which the GitHub App allows
export type InspectionScheduleFieldProps = SchedulePauseProps & {
	frequency?: InspectionFrequency
	onFrequencyChange?: (frequency: ScheduledInspectionFrequency) => void
	canScheduleWeekly?: boolean
	canStartOnPush?: boolean
	// select a time and calendar position
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
	isDisabled?: boolean

	// each choice's change
	onScheduledTimeChange: (scheduledTime: string) => void
	onScheduledDayOfWeekChange: (scheduledDayOfWeek: DayOfWeek) => void
	onScheduledWeekOfMonthChange: (scheduledWeekOfMonth: WeekOfMonth) => void

	// the time zone line, which an existing inspection Topic's edit shows
	timeZoneLine?: ScheduleTimeZoneLineProps
}

// the field's words: its label, which names the frequency select too, and the week and day selects' names for a
// screen reader
export const INSPECTION_SCHEDULE_COPY = {
	frequencyLabel: "Frequency",
	weekLabel: SCHEDULED_WEEK_LABEL,
	dayLabel: "Scheduled day",
} as const

// older previews omit the frequency and show the monthly schedule
type InspectionFrequencyOption = { value: InspectionFrequency; label: string; isDisabled: boolean }
export const INSPECTION_FREQUENCY_OPTIONS: InspectionFrequencyOption[] = [
	{ value: "monthly", label: "Monthly", isDisabled: false },
]
const WEEKLY_OPTION: InspectionFrequencyOption = { value: "weekly", label: "Weekly", isDisabled: false }
const PUSH_OPTION: InspectionFrequencyOption = { value: "push", label: PUSH_SCHEDULE_SENTENCE, isDisabled: false }

/**
 * Lists the frequencies an inspection Topic's select offers: Monthly, Weekly where the owner's plan allows it, and On
 * push where the GitHub App is installed, or the frequency alone if the select cannot change it.
 */
export function toInspectionFrequencyOptions(
	frequency: InspectionFrequency,
	frequencyChoices?: { canScheduleWeekly?: boolean; canStartOnPush?: boolean },
): typeof INSPECTION_FREQUENCY_OPTIONS {
	// a fixed schedule lists its own frequency
	if (!frequencyChoices) {
		return frequency === "monthly"
			? INSPECTION_FREQUENCY_OPTIONS
			: [frequency === "weekly" ? WEEKLY_OPTION : PUSH_OPTION]
	}

	// a choice lists Monthly, and Weekly and On push where they are allowed or already picked
	return [
		...INSPECTION_FREQUENCY_OPTIONS,
		...(frequencyChoices.canScheduleWeekly || frequency === "weekly" ? [WEEKLY_OPTION] : []),
		...(frequencyChoices.canStartOnPush || frequency === "push" ? [PUSH_OPTION] : []),
	]
}

/**
 * Returns the Clipboard's schedule line, as "Monthly on the first Monday at 9:00 AM UTC", in the Topic's time zone, or
 * in UTC for a schedule that names none. A weekday or week this release does not know leaves the day out, and a kind it
 * does not know has no line.
 */
export function toInspectionScheduleLabel({
	frequency,
	inspectionKind,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth = "first",
	scheduledTimeZone = UTC_TIME_ZONE,
}: {
	frequency?: InspectionFrequency
	inspectionKind: InspectionKind | UnknownCase
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek | UnknownCase
	scheduledWeekOfMonth?: WeekOfMonth | UnknownCase
	scheduledTimeZone?: string
}): string | null {
	// a kind this release does not know has no line
	if (inspectionKind === "unknown") {
		return null
	}

	// a push kind names the push, an older kind with no saved frequency its days apart
	if (frequency === "push") {
		return "On push to the default branch"
	}
	if (!frequency && !usesLegacyMonthlySchedule(inspectionKind)) {
		const time = toScheduledTimeWithTimeZoneLabel(scheduledTime, scheduledTimeZone)
		return `Every ${INSPECTION_KINDS[inspectionKind].frequencyDays} days at ${time}`
	}

	// a weekly or a monthly kind writes the sentence a scan Topic's schedule does
	const scheduleFields = { scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone }
	return toScheduleSentence({ ...scheduleFields, frequency: toInspectionScheduledSlotFrequency(frequency) })
}

/**
 * Returns an inspection Topic's Clipboard line in its own time zone, read in the device's time zone if it is still in
 * UTC.
 */
export function toTopicInspectionScheduleLabel(
	topic: Pick<TopicResponse, "inspectionRepository" | "scheduledTime" | "scheduledDayOfWeek" | "scheduledTimeZone">,
	inspectionKind: InspectionKind | UnknownCase,
): string | null {
	const frequency = topic.inspectionRepository?.frequency
	return toInspectionScheduleLabel({
		// set the inspection's frequency and week after the Topic's own, which are a scan's
		...toDeviceTimeZoneTopicSchedule(topic, toInspectionScheduledSlotFrequency(frequency)),
		frequency,
		inspectionKind,
		scheduledWeekOfMonth: topic.inspectionRepository?.scheduledWeekOfMonth,
	})
}
