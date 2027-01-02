import { isFixedTopicSetting, isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toSchedulePauseLabel } from "@carlnotes/core/lib/scanCalendarCopy"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { InspectionScheduleField } from "@/components/inspection/InspectionScheduleField"
import { hasDailySlotLeft, ScheduleFields } from "./EditTopicFields"
import type { useTopicFields } from "./useTopicFields"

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
	topicFields: ReturnType<typeof useTopicFields>
	dailyTopicsRemaining?: number
	dailyTopicLimit?: number
}) {
	// an existing Topic's Pause switch, and the time zone line that both schedules show
	const pauseSwitch = topicFields.isSchedulePaused !== undefined && (
		<LabeledSwitch
			label={toSchedulePauseLabel(topicFields.isSchedulePaused)}
			isChecked={topicFields.isSchedulePaused}
			onChange={topicFields.setIsSchedulePaused}
		/>
	)
	const timeZoneLine = {
		scheduledTimeZone: topicFields.scheduledTimeZone,
		deviceTimeZone: topicFields.deviceTimeZone,
		onUseDeviceTimeZone: topicFields.useDeviceTimeZone,
	}

	// an inspection Topic's schedule, or a Topic's scan frequency, scheduled time, week (monthly only), day (weekly and
	// monthly), and time zone line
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
				timeZoneLine={timeZoneLine}
				isPaused={topicFields.isSchedulePaused}
				pauseSwitch={pauseSwitch}
			/>
		)
	}
	return (
		<ScheduleFields
			frequency={topicFields.frequency}
			isFrequencyFixed={isFixedTopicSetting(topic, "frequency")}
			onFrequencyChange={topicFields.setFrequency}
			hasDailySlot={hasDailySlotLeft(dailyTopicsRemaining, topic?.frequency)}
			dailyTopicsRemaining={dailyTopicsRemaining}
			dailyTopicLimit={dailyTopicLimit}
			scheduledTime={topicFields.scheduledTime}
			onScheduledTimeChange={topicFields.setScheduledTime}
			scheduledDayOfWeek={topicFields.scheduledDayOfWeek}
			onScheduledDayOfWeekChange={topicFields.setScheduledDayOfWeek}
			scheduledWeekOfMonth={topicFields.scheduledWeekOfMonth}
			onScheduledWeekOfMonthChange={topicFields.setScheduledWeekOfMonth}
			timeZoneLine={timeZoneLine}
			isPaused={topicFields.isSchedulePaused}
			pauseSwitch={pauseSwitch}
		/>
	)
}
