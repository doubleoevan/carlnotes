import type { DayOfWeek, WeekOfMonth } from "@carlnotes/contracts/enums"
import type { InspectionFrequency } from "@carlnotes/contracts/plans"
import {
	INSPECTION_DAY_OPTIONS,
	INSPECTION_SCHEDULE_COPY,
	INSPECTION_WEEK_OPTIONS,
	inspectionFrequencyOptions,
} from "@carlnotes/core/lib/inspectionScheduleField"
import { useId } from "react"
import { FieldLabel } from "@/components/common/FieldLabel"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { TimePicker } from "@/components/topic/TimePicker"

// one of the field's selects: its value, its options, its width, and its name for a screen reader or its label's id
type ScheduleSelectProps<Value extends string> = {
	value: Value
	options: { value: Value; label: string; isDisabled: boolean }[]
	className: string
	isDisabled?: boolean
	id?: string
	label?: string
	onChange?: (value: Value) => void
}

/**
 * An inspection Topic's schedule: the frequency, set by the owner’s plan, the week of
 * the month, the weekday, and the time.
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
	const frequencySelectId = useId()
	return (
		<div>
			<FieldLabel htmlFor={frequencySelectId}>{INSPECTION_SCHEDULE_COPY.frequencyLabel}</FieldLabel>

			{/* the frequency, the week of the month, the weekday, and the time in one row of a dialog's width, each select
			    as wide as its longest option with a little less padding than a select's default */}
			<div className="flex flex-wrap gap-2">
				<ScheduleSelect
					id={frequencySelectId}
					value={frequency}
					options={inspectionFrequencyOptions(frequency)}
					className="w-25 px-2.5"
					isDisabled={isDisabled}
				/>
				{frequency === "monthly" && (
					<ScheduleSelect
						label={INSPECTION_SCHEDULE_COPY.weekLabel}
						value={scheduledWeekOfMonth}
						options={INSPECTION_WEEK_OPTIONS}
						className="w-24 px-2.5"
						isDisabled={isDisabled}
						onChange={onScheduledWeekOfMonthChange}
					/>
				)}
				<ScheduleSelect
					label={INSPECTION_SCHEDULE_COPY.dayLabel}
					value={scheduledDayOfWeek}
					options={INSPECTION_DAY_OPTIONS}
					className="w-31 px-2.5"
					isDisabled={isDisabled}
					onChange={onScheduledDayOfWeekChange}
				/>
				<TimePicker
					scheduledTime={scheduledTime}
					isDisabled={isDisabled}
					className="w-26 px-2.5"
					onChange={onScheduledTimeChange}
				/>
			</div>
		</div>
	)
}

// one of the field's selects, its disabled options listed but not pickable
function ScheduleSelect<Value extends string>({
	value,
	options,
	className,
	isDisabled,
	id,
	label,
	onChange,
}: ScheduleSelectProps<Value>) {
	return (
		<Select value={value} disabled={isDisabled} onValueChange={(nextValue) => onChange?.(nextValue as Value)}>
			<SelectTrigger id={id} className={className} aria-label={label}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value} disabled={option.isDisabled}>
						{option.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}
