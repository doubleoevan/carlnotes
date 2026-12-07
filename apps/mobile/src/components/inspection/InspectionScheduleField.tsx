import type { DayOfWeek, WeekOfMonth } from "@carlnotes/contracts/enums"
import {
	INSPECTION_DAY_OPTIONS,
	INSPECTION_FREQUENCY_OPTIONS,
	INSPECTION_MONTHLY_FREQUENCY,
	INSPECTION_SCHEDULE_COPY,
	INSPECTION_WEEK_OPTIONS,
} from "@carlnotes/core/lib/inspectionScheduleField"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { Text } from "@/components/primitives/text"
import { ScheduleRow } from "@/components/topic/EditTopicFields"

/**
 * An inspection Topic's schedule, as the web's: the frequency, with Monthly picked and Daily and Weekly still to come,
 * the week of the month, the weekday, and the time on the device's time picker.
 */
export function InspectionScheduleField({
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth,
	isDisabled,
	onScheduledTimeChange,
	onScheduledDayOfWeekChange,
	onScheduledWeekOfMonthChange,
}: {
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
							value={INSPECTION_MONTHLY_FREQUENCY}
							options={INSPECTION_FREQUENCY_OPTIONS}
							isDisabled={isDisabled}
							onChange={() => {}}
						/>
						<ChoiceSelect
							label={INSPECTION_SCHEDULE_COPY.weekLabel}
							value={scheduledWeekOfMonth}
							options={INSPECTION_WEEK_OPTIONS}
							isDisabled={isDisabled}
							onChange={(week) => onScheduledWeekOfMonthChange(week as WeekOfMonth)}
						/>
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
