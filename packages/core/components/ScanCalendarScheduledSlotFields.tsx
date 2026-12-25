// the schedule card's section for the Topic's next Scheduled Slot: its heading, a day and a time select that move that
// slot alone with the switch that skips it at the right of their row, and who moved or skipped it
import type { ScanCalendarEntry, ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { toTwelveHourTimeLabel } from "@carlnotes/contracts/scheduleLabels"
import { typeRoles } from "@carlnotes/nightshift/typography"
import {
	SCAN_CALENDAR_DAY_LABEL,
	SCAN_CALENDAR_SKIP_LABEL,
	SCAN_CALENDAR_TIME_LABEL,
	toScheduleChangeAuthorPrefix,
	toScheduledSlotDayLabel,
	toScheduledSlotHeading,
} from "../lib/scanCalendarCopy"
import {
	toDeviceClockTime,
	toDeviceDayAtTime,
	toNextScheduledSlotDays,
	toNextScheduledSlotTimes,
} from "../lib/scanCalendarScheduleDraft"
import type { ScanCalendarScheduleElements } from "./ScanCalendarScheduleCard"

// the slot with its Topic, the calendar's entries the move rules read, the clock, and the slot's move, skip and undo
type ScanCalendarScheduledSlotFieldsProps = {
	entry: ScanCalendarEntry
	topic: ScanCalendarTopic
	entries: ScanCalendarEntry[]
	now: Date
	onMove: (movedTo: Date) => void
	onSkip: () => void
	onPutBack: () => void
	elements: ScanCalendarScheduleElements
}

/**
 * Shows the slot's day and time, which move it alone at once, and the switch that skips it or puts it back.
 */
export function ScanCalendarScheduledSlotFields({
	entry,
	topic,
	entries,
	now,
	onMove,
	onSkip,
	onPutBack,
	elements: { Group, Text, Select, Switch, UserLink },
}: ScanCalendarScheduledSlotFieldsProps) {
	// the slot's day and time on the device, the days and times a move may pick, and whether it is skipped
	const startsAt = new Date(entry.startsAt)
	const clockValue = toDeviceClockTime(startsAt)
	const days = toNextScheduledSlotDays({ entry, topic, entries, now })
	const isSkipped = entry.state === "skipped"
	const { scheduleChange } = entry

	// a pick moves the slot to that day at its time, or to that time on its day
	const pickDay = (value: string): void => {
		const day = days.find((candidate) => candidate.toDateString() === value)
		if (day && value !== startsAt.toDateString()) {
			onMove(toDeviceDayAtTime(day, clockValue))
		}
	}
	const pickTime = (value: string): void => {
		if (value !== clockValue) {
			onMove(toDeviceDayAtTime(startsAt, value))
		}
	}
	return (
		<Group className="flex flex-col gap-1.5 pt-1">
			<Text className={`text-muted-foreground ${typeRoles.sectionLabel.className}`}>
				{toScheduledSlotHeading(entry.kind, true)}
			</Text>

			{/* the day and the time, which a skipped slot keeps still, with the skip at the right of their row */}
			<Group className="flex flex-row flex-wrap items-center justify-between gap-2">
				<Group className="flex flex-row flex-wrap gap-2">
					<Select
						label={SCAN_CALENDAR_DAY_LABEL}
						value={startsAt.toDateString()}
						isDisabled={isSkipped}
						options={days.map((day) => ({ value: day.toDateString(), label: toScheduledSlotDayLabel(day) }))}
						onChange={pickDay}
					/>
					<Select
						label={SCAN_CALENDAR_TIME_LABEL}
						value={clockValue}
						isDisabled={isSkipped}
						options={toNextScheduledSlotTimes(startsAt).map((time) => ({
							value: time,
							label: toTwelveHourTimeLabel(time),
						}))}
						onChange={pickTime}
					/>
				</Group>
				<Switch
					label={SCAN_CALENDAR_SKIP_LABEL}
					isChecked={isSkipped}
					onChange={(isChecked) => (isChecked ? onSkip() : onPutBack())}
				/>
			</Group>
			{/* who moved or skipped it, with their avatar linked to their profile */}
			{scheduleChange?.author && (
				<Group className="flex flex-row items-center gap-1.5">
					<Text className="text-muted-foreground text-sm">{toScheduleChangeAuthorPrefix(scheduleChange.kind)}</Text>
					<UserLink user={scheduleChange.author} />
				</Group>
			)}
		</Group>
	)
}
