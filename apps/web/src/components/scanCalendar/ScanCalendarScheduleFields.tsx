import type { ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { isFixedTopicSetting } from "@carlnotes/contracts/topicKinds"
import {
	type ScanCalendarScheduleDraft,
	toScanCalendarScheduleFieldChanges,
} from "@carlnotes/core/lib/scanCalendarScheduleDraft"
import type { SchedulePauseProps, ScheduleTimeZoneLineProps } from "@carlnotes/core/lib/topicSchedule"
import { InspectionScheduleField } from "@/components/inspection/InspectionScheduleField"
import { ScheduleFields } from "@/components/topic/EditTopicFields"

/**
 * Shows the schedule card's schedule fields: the Topic edit's own, or an inspection Topic's with the frequencies its
 * plan and its GitHub App allow. A daily frequency past the owner's limit is refused by the save, whose toast says why.
 */
export function ScanCalendarScheduleFields({
	topic,
	draft,
	onDraftChange,
	timeZoneLine,
	isPaused,
	pauseSwitch,
}: SchedulePauseProps & {
	topic: ScanCalendarTopic
	draft: ScanCalendarScheduleDraft
	onDraftChange: (draft: ScanCalendarScheduleDraft) => void
	timeZoneLine: ScheduleTimeZoneLineProps
}) {
	// each field's change, the week a monthly schedule reads, and an inspection Topic's frequency
	const { scheduledWeekOfMonth, inspectionFrequency, onFrequencyChange, onInspectionFrequencyChange, changes } =
		toScanCalendarScheduleFieldChanges({
			topic,
			draft,
			onDraftChange,
		})

	// an inspection Topic offers the frequencies its plan and its GitHub App allow
	if (inspectionFrequency) {
		return (
			<InspectionScheduleField
				frequency={inspectionFrequency}
				onFrequencyChange={onInspectionFrequencyChange}
				canScheduleWeekly={topic.canScheduleWeekly}
				canStartOnPush={topic.canStartOnPush}
				scheduledTime={draft.scheduledTime}
				scheduledDayOfWeek={draft.scheduledDayOfWeek}
				scheduledWeekOfMonth={scheduledWeekOfMonth}
				timeZoneLine={timeZoneLine}
				isPaused={isPaused}
				pauseSwitch={pauseSwitch}
				{...changes}
			/>
		)
	}
	return (
		<ScheduleFields
			frequency={draft.frequency}
			isFrequencyFixed={isFixedTopicSetting(topic, "frequency")}
			onFrequencyChange={onFrequencyChange}
			hasDailySlot
			dailyTopicsRemaining={undefined}
			dailyTopicLimit={undefined}
			shouldShowQuota={false}
			scheduledTime={draft.scheduledTime}
			scheduledDayOfWeek={draft.scheduledDayOfWeek}
			scheduledWeekOfMonth={scheduledWeekOfMonth}
			timeZoneLine={timeZoneLine}
			isPaused={isPaused}
			pauseSwitch={pauseSwitch}
			{...changes}
		/>
	)
}
