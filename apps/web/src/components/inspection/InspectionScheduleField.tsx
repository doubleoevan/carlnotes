import {
	INSPECTION_SCHEDULE_COPY,
	type InspectionScheduleFieldProps,
	toInspectionFrequencyOptions,
} from "@carlnotes/core/lib/inspectionScheduleField"
import { DAY_OF_WEEK_OPTIONS, WEEK_OF_MONTH_OPTIONS } from "@carlnotes/core/lib/topicSchedule"
import { useId } from "react"
import { FieldLabel } from "@/components/common/FieldLabel"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { ScheduleSelectsRow, ScheduleTimeZoneLine } from "@/components/topic/EditTopicFields"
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
	const frequencySelectId = useId()
	return (
		<div>
			<FieldLabel htmlFor={frequencySelectId}>{INSPECTION_SCHEDULE_COPY.frequencyLabel}</FieldLabel>

			{/* the frequency, the week of the month, the weekday, and the time in one row of a dialog's width, each select
			    as wide as its longest option with a little less padding than a select's default. On push has no slot */}
			<ScheduleSelectsRow isPaused={isPaused} pauseSwitch={pauseSwitch}>
				<ScheduleSelect
					id={frequencySelectId}
					value={frequency}
					options={toInspectionFrequencyOptions(
						frequency,
						onFrequencyChange ? { canScheduleWeekly, canStartOnPush } : undefined,
					)}
					className="w-25 px-2.5"
					onChange={onFrequencyChange}
					isDisabled={isDisabled}
				/>
				{frequency !== "push" && (
					<>
						{frequency === "monthly" && (
							<ScheduleSelect
								label={INSPECTION_SCHEDULE_COPY.weekLabel}
								value={scheduledWeekOfMonth}
								options={WEEK_OF_MONTH_OPTIONS}
								className="w-24 px-2.5"
								isDisabled={isDisabled}
								onChange={onScheduledWeekOfMonthChange}
							/>
						)}
						<ScheduleSelect
							label={INSPECTION_SCHEDULE_COPY.dayLabel}
							value={scheduledDayOfWeek}
							options={DAY_OF_WEEK_OPTIONS}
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
					</>
				)}
			</ScheduleSelectsRow>
			{timeZoneLine && frequency !== "push" && <ScheduleTimeZoneLine {...timeZoneLine} />}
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
