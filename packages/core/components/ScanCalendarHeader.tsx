// the Scan Calendar's header: the title with the feed's button
import type { ReactNode } from "react"
import { SCAN_CALENDAR_TITLE } from "../lib/scanCalendarCopy"
import type { ScanCalendarElements } from "./ScanCalendar"

/**
 * Shows the Scan Calendar's title and the feed's button.
 */
export function ScanCalendarHeader({
	feedButton,
	elements,
}: {
	feedButton?: ReactNode
	elements: ScanCalendarElements
}) {
	const { Group, Title } = elements
	return (
		<Group className="flex flex-row flex-wrap items-center justify-between gap-2">
			<Title>{SCAN_CALENDAR_TITLE}</Title>
			{feedButton}
		</Group>
	)
}
