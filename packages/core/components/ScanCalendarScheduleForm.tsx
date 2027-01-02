// the schedule card's form for the Topic a press loaded: the Topic edit's schedule fields with the pause switch at the
// end of their row. A change saves at once, and the save's toast says so
import type { ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { toDeviceTimeZoneSchedule } from "@carlnotes/contracts/scheduleSaves"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { useState } from "react"
import { toSchedulePauseLabel } from "../lib/scanCalendarCopy"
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

	// a changed field reads the schedule in the device's time zone, as the Topic edit does, and turns the pause off.
	// the time zone line and the pause keep the other
	const changeDraft = (changedDraft: ScanCalendarScheduleDraft): void =>
		saveDraft({ ...changedDraft, scheduledTimeZone: deviceTimeZone, isSchedulePaused: false })
	const timeZoneLine: ScheduleTimeZoneLineProps = {
		scheduledTimeZone: draft.scheduledTimeZone,
		deviceTimeZone,
		onUseDeviceTimeZone: () => saveDraft({ ...draft, scheduledTimeZone: deviceTimeZone }),
	}
	return (
		<Group className="pt-1">
			<ScheduleFields
				topic={topic}
				draft={draft}
				onDraftChange={changeDraft}
				timeZoneLine={timeZoneLine}
				isPaused={draft.isSchedulePaused}
				pauseSwitch={
					<Switch
						label={toSchedulePauseLabel(!!draft.isSchedulePaused)}
						isChecked={draft.isSchedulePaused ?? false}
						onChange={(isSchedulePaused) => saveDraft({ ...draft, isSchedulePaused })}
					/>
				}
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
		frequency: isInspectionTopic(topic) ? topic.slotFrequency : frequency,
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
		...(isInspectionTopic(topic) && topic.scheduledFrequency ? { scheduledFrequency: topic.scheduledFrequency } : {}),
	}
}
