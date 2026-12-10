import type { DayOfWeek, WeekOfMonth } from "@carlnotes/contracts/enums"
import {
	INSPECTION_DAY_OPTIONS,
	INSPECTION_SCHEDULE_COPY,
	INSPECTION_WEEK_OPTIONS,
	type InspectionScheduleFieldProps,
	toInspectionFrequencyOptions,
} from "@carlnotes/core/lib/inspectionScheduleField"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { ScheduleRow } from "@/components/topic/EditTopicFields"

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
								options={INSPECTION_WEEK_OPTIONS}
								isDisabled={isDisabled}
								onChange={(week) => onScheduledWeekOfMonthChange(week as WeekOfMonth)}
							/>
						)}
						<ChoiceSelect
							label={INSPECTION_SCHEDULE_COPY.dayLabel}
							value={scheduledDayOfWeek}
							options={INSPECTION_DAY_OPTIONS}
							isDisabled={isDisabled}
							onChange={(day) => onScheduledDayOfWeekChange(day as DayOfWeek)}
						/>
					</>
				}
			/>
		</View>
	)
}
