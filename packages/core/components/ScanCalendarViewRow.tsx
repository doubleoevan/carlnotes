// the row over the Scan Calendar's view: the Filters menu at the left, the date and the time zone in the middle, and
// the view select at the right
import { toTimeZoneLabel } from "@carlnotes/contracts/time"
import { cn } from "@carlnotes/nightshift/classNames"
import { type CalendarView, calendarViewNames } from "@carlnotes/nightshift/components/calendar"
import type { ReactNode } from "react"
import { SCAN_CALENDAR_VIEW_LABELS, SCAN_CALENDAR_VIEW_SELECT_LABEL, toViewDateLabel } from "../lib/scanCalendarCopy"
import type { ScanCalendarElements } from "./ScanCalendar"

// the view select's choices
const VIEW_OPTIONS = calendarViewNames.map((viewName) => ({
	value: viewName,
	label: SCAN_CALENDAR_VIEW_LABELS[viewName],
}))

/**
 * Shows the Scan Calendar's Filters menu, the date it shows with the time zone its times are in, and the select that
 * picks its view.
 */
export function ScanCalendarViewRow({
	view,
	onViewChange,
	date,
	deviceTimeZone,
	isPhone,
	filterMenu,
	elements: { Group, Text, Select },
}: {
	view: CalendarView
	onViewChange: (view: CalendarView) => void
	date: Date
	deviceTimeZone: string
	isPhone: boolean
	filterMenu: ReactNode
	elements: ScanCalendarElements
}) {
	return (
		<Group className="flex flex-row items-center justify-between gap-2">
			{filterMenu}
			<Text
				className={cn("font-display text-foreground min-w-0 flex-1 text-center", isPhone ? "text-sm" : "text-base")}
			>
				{toViewDateLabel(date, toTimeZoneLabel(deviceTimeZone, "long"), isPhone)}
			</Text>
			<Select
				label={SCAN_CALENDAR_VIEW_SELECT_LABEL}
				value={view}
				options={VIEW_OPTIONS}
				onChange={(value) => onViewChange(calendarViewNames.find((viewName) => viewName === value) ?? view)}
			/>
		</Group>
	)
}
