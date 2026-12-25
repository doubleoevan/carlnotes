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
import { ScheduleRow, ScheduleTimeZoneLine } from "@/components/topic/EditTopicFields"

/** Shows a monthly schedule and the weekly option when the owner’s plan allows it. */
export function InspectionScheduleField({
	frequency = "monthly",
	onFrequencyChange,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth,
	isDisabled,
	onScheduledTimeChange,
	onScheduledDayOfWeekChange,
	onScheduledWeekOfMonthChange,
	timeZoneLine,
}: InspectionScheduleFieldProps) {
	return (
		<View className="gap-2">
			<Text className="text-sm font-medium">{INSPECTION_SCHEDULE_COPY.frequencyLabel}</Text>

			{/* the frequency, the week of the month, the weekday, and the time in one row */}
			<ScheduleRow
				scheduledTime={scheduledTime}
				isDisabled={isDisabled}
				onScheduledTimeChange={onScheduledTimeChange}
				start={
					<>
						<ChoiceSelect
							label={INSPECTION_SCHEDULE_COPY.frequencyLabel}
							value={frequency}
							options={toInspectionFrequencyOptions(frequency, !!onFrequencyChange)}
							isDisabled={isDisabled}
							onChange={(value) => {
								if (value === "weekly" || value === "monthly") {
									onFrequencyChange?.(value)
								}
							}}
						/>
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
			{timeZoneLine && <ScheduleTimeZoneLine {...timeZoneLine} />}
		</View>
	)
}
