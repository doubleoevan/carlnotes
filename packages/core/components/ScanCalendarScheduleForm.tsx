// the schedule card's form for the Topic a press loaded: the Topic edit's schedule fields with the pause switch beside
// them. A change saves at once, and the save's toast says so
import type { ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { toDeviceTimeZoneSchedule } from "@carlnotes/contracts/scheduleSaves"
import { useState } from "react"
import { SCAN_CALENDAR_PAUSE_LABEL } from "../lib/scanCalendarCopy"
import type { ScanCalendarScheduleDraft } from "../lib/scanCalendarScheduleDraft"
import type { ScheduleTimeZoneLineProps } from "../lib/topicSchedule"
import type { ScanCalendarScheduleElements } from "./ScanCalendarScheduleCard"

// the Topic, the device's time zone, and the save, which says whether it went through
type ScanCalendarScheduleFormProps = {
	topic: ScanCalendarTopic
	deviceTimeZone: string
	now?: Date
	onSave: (draft: ScanCalendarScheduleDraft) => Promise<boolean>
	elements: ScanCalendarScheduleElements
}

/**
 * Shows the schedule fields of the Topic a press loaded and its pause, each saved as it changes.
 */
export function ScanCalendarScheduleForm({
	topic,
	deviceTimeZone,
	now = new Date(),
	onSave,
	elements: { Group, ScheduleFields, Switch },
}: ScanCalendarScheduleFormProps) {
	// the fields as the Topic holds them, read in the device's time zone if still in UTC, and the change being saved
	const savedDraft = toScheduleDraft(topic, deviceTimeZone, now)
	const [draft, setDraft] = useState(savedDraft)

	// a change shows at once and saves, and a failed save puts the fields back
	const saveDraft = (changedDraft: ScanCalendarScheduleDraft): void => {
		setDraft(changedDraft)
		void onSave(changedDraft).then((isSaved) => {
			if (!isSaved) {
				setDraft(savedDraft)
			}
		})
	}

	// a changed field reads the schedule in the device's time zone, as the Topic edit does, and the pause keeps the
	// time zone
	const changeDraft = (changedDraft: ScanCalendarScheduleDraft): void =>
		saveDraft({ ...changedDraft, scheduledTimeZone: deviceTimeZone })
	const timeZoneLine: ScheduleTimeZoneLineProps = {
		scheduledTimeZone: draft.scheduledTimeZone,
		deviceTimeZone,
		onUseDeviceTimeZone: () => changeDraft(draft),
	}
	return (
		<Group className="flex flex-row flex-wrap items-end justify-between gap-3 pt-1">
			<Group className="min-w-0 flex-1">
				<ScheduleFields topic={topic} draft={draft} onDraftChange={changeDraft} timeZoneLine={timeZoneLine} />
			</Group>
			<Switch
				label={SCAN_CALENDAR_PAUSE_LABEL}
				isChecked={draft.isSchedulePaused ?? false}
				onChange={(isSchedulePaused) => saveDraft({ ...draft, isSchedulePaused })}
			/>
		</Group>
	)
}

// a Topic's fields as the form edits them, read in the device's time zone if the Topic is still in UTC, so a save
// stores it
function toScheduleDraft(topic: ScanCalendarTopic, deviceTimeZone: string, now: Date): ScanCalendarScheduleDraft {
	const { frequency, scheduledWeekOfMonth } = topic
	const { scheduledTime, scheduledDayOfWeek, scheduledTimeZone } = toDeviceTimeZoneSchedule({
		schedule: topic,
		frequency: topic.inspectionKind ? topic.scheduledFrequency : frequency,
		deviceTimeZone,
		now,
	})
	return {
		frequency,
		scheduledTime,
		scheduledDayOfWeek,
		scheduledWeekOfMonth,
		scheduledTimeZone,
		isSchedulePaused: topic.isSchedulePaused,
		...(topic.inspectionKind && topic.scheduledFrequency ? { scheduledFrequency: topic.scheduledFrequency } : {}),
	}
}
