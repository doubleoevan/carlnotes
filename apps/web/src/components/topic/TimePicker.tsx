import { toTwelveHourTimeLabel } from "@carlnotes/contracts/scheduleLabels"
import { cn } from "@carlnotes/nightshift/classNames"
import * as SelectPrimitive from "@radix-ui/react-select"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/primitives/select"

// every half-hour of the day, paired as an AM slot and its PM counterpart
const TIME_ROWS = Array.from({ length: 24 }, (_, index) => {
	const hours = String(Math.floor(index / 2)).padStart(2, "0")
	const minutes = index % 2 === 0 ? "00" : "30"
	return { am: `${hours}:${minutes}`, pm: `${String(Number(hours) + 12).padStart(2, "0")}:${minutes}` }
})

/**
 * A time-of-day picker: the shared Select with its options laid out AM and PM side by side, its trigger w-32 unless a
 * className sets another width.
 */
export function TimePicker({
	scheduledTime,
	isDisabled,
	className,
	onChange,
}: {
	scheduledTime: string
	isDisabled?: boolean
	className?: string
	onChange: (scheduledTime: string) => void
}) {
	// a time off the half hour, such as one a calendar move set, is listed above the half hours so the list shows it
	// picked
	const isOffHalfHour = !TIME_ROWS.some(({ am, pm }) => am === scheduledTime || pm === scheduledTime)
	return (
		<Select value={scheduledTime} disabled={isDisabled} onValueChange={onChange}>
			<SelectTrigger className={cn("w-32", className)} aria-label="Scheduled time">
				<SelectValue>{toTwelveHourTimeLabel(scheduledTime)}</SelectValue>
			</SelectTrigger>
			<SelectContent className="w-48">
				{/* the off-half-hour time alone, in a half-width slot */}
				{isOffHalfHour && (
					<div className="flex">
						<TimeSlot time={scheduledTime} />
					</div>
				)}
				{/* one row per half-hour, its AM slot on the left and its PM slot on the right */}
				{TIME_ROWS.map(({ am, pm }) => (
					<div key={am} className="flex gap-1">
						<TimeSlot time={am} />
						<TimeSlot time={pm} />
					</div>
				))}
			</SelectContent>
		</Select>
	)
}

// one selectable time slot, half the width of the list
function TimeSlot({ time }: { time: string }) {
	return (
		<SelectPrimitive.Item
			value={time}
			className={cn(
				"focus:bg-accent focus:text-accent-foreground data-[state=checked]:bg-primary/15",
				"flex min-h-9 w-1/2 cursor-default items-center rounded-sm px-2 text-sm outline-hidden select-none",
			)}
		>
			<SelectPrimitive.ItemText>{toTwelveHourTimeLabel(time)}</SelectPrimitive.ItemText>
		</SelectPrimitive.Item>
	)
}
