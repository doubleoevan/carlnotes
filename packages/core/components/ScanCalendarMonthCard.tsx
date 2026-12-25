// the Scan Calendar's month card: Today, the arrows and the month's title at its top, then the month
import type { CalendarView } from "@carlnotes/nightshift/components/calendar"
import type { ReactNode } from "react"
import {
	SCAN_CALENDAR_NEXT_LABEL,
	SCAN_CALENDAR_PREVIOUS_LABEL,
	SCAN_CALENDAR_TODAY_LABEL,
} from "../lib/scanCalendarCopy"
import { toPreviousOrNextViewDate } from "../lib/scanCalendarView"
import type { ScanCalendarElements } from "./ScanCalendar"

// the card, the full width of a narrow screen, and as wide as a phone's month beside the schedule card on a wider one
const MONTH_CARD_CLASS =
	"border-border bg-card flex w-full sm:max-w-sm flex-col gap-2 rounded-lg border p-3 shadow-raised"

/**
 * Shows the controls that pick the Scan Calendar's date over the month that picks a day.
 */
export function ScanCalendarMonthCard({
	view,
	date,
	onDateChange,
	toNow,
	month,
	elements: { Group, Text, Button },
}: {
	view: CalendarView
	date: Date
	onDateChange: (date: Date) => void
	toNow: () => Date
	month: ReactNode
	elements: ScanCalendarElements
}) {
	const monthTitle = date.toLocaleDateString("en-US", { month: "long", year: "numeric" })
	return (
		<Group className={MONTH_CARD_CLASS}>
			{/* Today, the arrows, and the month's title */}
			<Group className="flex flex-row items-center gap-1">
				<Button label={SCAN_CALENDAR_TODAY_LABEL} variant="plain" onPress={() => onDateChange(toNow())}>
					{SCAN_CALENDAR_TODAY_LABEL}
				</Button>
				<Button
					label={SCAN_CALENDAR_PREVIOUS_LABEL}
					variant="ghost"
					icon="previous"
					onPress={() => onDateChange(toPreviousOrNextViewDate(view, date, -1))}
				/>
				<Button
					label={SCAN_CALENDAR_NEXT_LABEL}
					variant="ghost"
					icon="next"
					onPress={() => onDateChange(toPreviousOrNextViewDate(view, date, 1))}
				/>
				<Text className="text-foreground px-1 text-base font-medium">{monthTitle}</Text>
			</Group>

			{/* the month that picks a day */}
			{month}
		</Group>
	)
}
