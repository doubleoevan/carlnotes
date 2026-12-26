import type { DayOfWeek, WeekOfMonth } from "@carlnotes/contracts/enums"
import {
	INSPECTION_SCHEDULE_COPY,
	type InspectionScheduleFieldProps,
	toInspectionFrequencyOptions,
} from "@carlnotes/core/lib/inspectionScheduleField"
import { DAY_OF_WEEK_OPTIONS, WEEK_OF_MONTH_OPTIONS } from "@carlnotes/core/lib/topicSchedule"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { ScheduleRow, ScheduleSelectsRow, ScheduleTimeZoneLine } from "@/components/topic/EditTopicFields"

/**
 * Shows an inspection Topic's frequency, with Weekly and On push where they are allowed, and the week, day and time of
 * a scheduled frequency.
 */
export function InspectionScheduleField({
	frequency = "monthly",
	onFrequencyChange,
	canScheduleWeekly,
	canStartOnPush,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth,
	isDisabled,
	onScheduledTimeChange,
	onScheduledDayOfWeekChange,
	onScheduledWeekOfMonthChange,
	timeZoneLine,
	isPaused,
	pauseSwitch,
}: InspectionScheduleFieldProps) {
	// the frequencies the select offers, and the picked one's change
	const frequencyOptions = toInspectionFrequencyOptions(
		frequency,
		onFrequencyChange ? { canScheduleWeekly, canStartOnPush } : undefined,
	)
	const frequencySelect = (
		<ChoiceSelect
			label={INSPECTION_SCHEDULE_COPY.frequencyLabel}
			value={frequency}
			options={frequencyOptions}
			isDisabled={isDisabled}
			onChange={(value) => {
				const pickedOption = frequencyOptions.find((option) => option.value === value)
				if (pickedOption) {
					onFrequencyChange?.(pickedOption.value)
				}
			}}
		/>
	)
	return (
		<View className="gap-2">
			<Text className="text-sm font-medium">{INSPECTION_SCHEDULE_COPY.frequencyLabel}</Text>

			{/* the frequency, the week of the month, the weekday, and the time in one row. On push has no slot */}
			{frequency === "push" ? (
				<ScheduleSelectsRow isPaused={isPaused} pauseSwitch={pauseSwitch}>
					{frequencySelect}
				</ScheduleSelectsRow>
			) : (
				<ScheduleRow
					scheduledTime={scheduledTime}
					isDisabled={isDisabled}
					onScheduledTimeChange={onScheduledTimeChange}
					isPaused={isPaused}
					pauseSwitch={pauseSwitch}
					start={
						<>
							{frequencySelect}
							{frequency === "monthly" && (
								<ChoiceSelect
									label={INSPECTION_SCHEDULE_COPY.weekLabel}
									value={scheduledWeekOfMonth}
									options={WEEK_OF_MONTH_OPTIONS}
									isDisabled={isDisabled}
									onChange={(week) => onScheduledWeekOfMonthChange(week as WeekOfMonth)}
								/>
							)}
							<ChoiceSelect
								label={INSPECTION_SCHEDULE_COPY.dayLabel}
								value={scheduledDayOfWeek}
								options={DAY_OF_WEEK_OPTIONS}
								isDisabled={isDisabled}
								onChange={(day) => onScheduledDayOfWeekChange(day as DayOfWeek)}
							/>
						</>
					}
				/>
			)}
			{timeZoneLine && frequency !== "push" && <ScheduleTimeZoneLine {...timeZoneLine} />}
		</View>
	)
}
