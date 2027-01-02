import { isFixedTopicSetting, isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { useTopicFields } from "@carlnotes/core/hooks/useTopicFields"
import { toSchedulePauseLabel } from "@carlnotes/core/lib/scanCalendarCopy"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { InspectionScheduleField } from "@/components/inspection/InspectionScheduleField"
import { ScheduleFields } from "./EditTopicFields"
import type { TopicAttachmentFile } from "./TopicAttachmentEditor"

/**
 * Shows a Topic's schedule fields, which are muted while the schedule is paused. An existing Topic's Pause switch is at
 * the right end of the row if the row has room.
 */
export function TopicScheduleFields({
	topic,
	topicFields,
	dailyTopicsRemaining,
	dailyTopicLimit,
}: {
	topic: TopicResponse | undefined
	topicFields: ReturnType<typeof useTopicFields<TopicAttachmentFile>>
	dailyTopicsRemaining?: number
	dailyTopicLimit?: number
}) {
	// an existing Topic's Pause switch
	const pauseSwitch = topicFields.isSchedulePaused !== undefined && (
		<LabeledSwitch
			label={toSchedulePauseLabel(topicFields.isSchedulePaused)}
			isChecked={topicFields.isSchedulePaused}
			onChange={topicFields.setIsSchedulePaused}
		/>
	)

	// show the schedule of an inspection Topic's Inspection, or else the schedule of the Topic's Scans
	if (isInspectionTopic(topic)) {
		return (
			<InspectionScheduleField
				frequency={topicFields.scheduledFrequency ?? topic?.inspectionRepository?.frequency}
				onFrequencyChange={topicFields.setScheduledFrequency}
				canScheduleWeekly={topic?.inspectionRepository?.canScheduleWeekly}
				canStartOnPush={topic?.inspectionRepository?.canStartOnPush}
				scheduledTime={topicFields.scheduledTime}
				scheduledDayOfWeek={topicFields.scheduledDayOfWeek}
				onScheduledTimeChange={topicFields.setScheduledTime}
				onScheduledDayOfWeekChange={topicFields.setScheduledDayOfWeek}
				scheduledWeekOfMonth={topicFields.scheduledWeekOfMonth}
				onScheduledWeekOfMonthChange={topicFields.setScheduledWeekOfMonth}
				timeZoneLine={{
					scheduledTimeZone: topicFields.scheduledTimeZone,
					deviceTimeZone: topicFields.deviceTimeZone,
					onUseDeviceTimeZone: topicFields.useDeviceTimeZone,
				}}
				isPaused={topicFields.isSchedulePaused}
				pauseSwitch={pauseSwitch}
			/>
		)
	}
	return (
		<ScheduleFields
			fields={topicFields}
			dailyTopicsRemaining={dailyTopicsRemaining}
			dailyTopicLimit={dailyTopicLimit}
			topicFrequency={topic?.frequency}
			isFrequencyFixed={isFixedTopicSetting(topic, "frequency")}
			isPaused={topicFields.isSchedulePaused}
			pauseSwitch={pauseSwitch}
		/>
	)
}
