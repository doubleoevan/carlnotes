import type { DayOfWeek, WeekOfMonth } from "@carlnotes/contracts/enums"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import {
	INSPECTION_DAY_OPTIONS,
	INSPECTION_SCHEDULE_COPY,
	INSPECTION_WEEK_OPTIONS,
	inspectionFrequencyOptions,
} from "@carlnotes/core/lib/inspectionScheduleField"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { ScheduleRow } from "@/components/topic/EditTopicFields"

/**
 * An inspection Topic's schedule, as the web's: the frequency, set by the owner’s plan,
 * the week of the month, the weekday, and the time on the device's time picker.
 */
export function InspectionScheduleField({
	frequency = "monthly",
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth,
	isDisabled,
	onScheduledTimeChange,
	onScheduledDayOfWeekChange,
	onScheduledWeekOfMonthChange,
}: {
	frequency?: InspectionFrequency
	scheduledTime: string
	scheduledDayOfWeek: DayOfWeek
	scheduledWeekOfMonth: WeekOfMonth
	isDisabled?: boolean
	onScheduledTimeChange: (scheduledTime: string) => void
	onScheduledDayOfWeekChange: (scheduledDayOfWeek: DayOfWeek) => void
	onScheduledWeekOfMonthChange: (scheduledWeekOfMonth: WeekOfMonth) => void
}) {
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
							options={inspectionFrequencyOptions(frequency)}
							isDisabled={isDisabled}
							onChange={() => {}}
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
