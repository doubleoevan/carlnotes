import { ScanCalendar, type ScanCalendarProps } from "@carlnotes/core/components/ScanCalendar"
import { SCAN_CALENDAR_TITLE } from "@carlnotes/core/lib/scanCalendarCopy"
import type { ScanCalendarToasts } from "@carlnotes/core/lib/scanCalendarWrites"
import { cn } from "@carlnotes/nightshift/classNames"
import { type UseNavigateResult, useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { ScanCalendarFeedButton } from "@/components/scanCalendar/ScanCalendarFeedDialog"
import { WEB_SCAN_CALENDAR_ELEMENTS } from "@/components/scanCalendar/scanCalendarElements"
import { useIsPhoneWidth } from "@/hooks/useIsPhoneWidth"
import { usePageTitle } from "@/hooks/usePageTitle"
import { PAGE_CLASS } from "@/lib/styleClasses"
import { toSeePlansToastAction } from "@/lib/toastActions"

// the browser's toasts: an Undo as a success's action, and See plans on the daily topic limit's error
function toWebScanCalendarToasts(navigate: UseNavigateResult<string>): ScanCalendarToasts {
	return {
		success: (text, action) =>
			toast.success(text, action && { action: { label: action.label, onClick: action.onPress } }),
		error: (text, offer) => toast.error(text, offer && { action: toSeePlansToastAction(navigate) }),
	}
}

/**
 * Shows the Scan Calendar at /calendar: the user's Scans and Inspections by day, week and month.
 */
export function ScanCalendarPage(props: Partial<Pick<ScanCalendarProps, "now" | "initialView" | "initialDate">>) {
	usePageTitle(SCAN_CALENDAR_TITLE)
	const navigate = useNavigate()
	const isPhone = useIsPhoneWidth()
	return (
		<main className={cn(PAGE_CLASS, "flex flex-col")}>
			{/* the calendar, with the feed's button beside its title */}
			<ScanCalendar
				{...props}
				isPhone={isPhone}
				canPurchase
				toasts={toWebScanCalendarToasts(navigate)}
				elements={WEB_SCAN_CALENDAR_ELEMENTS}
				feedButton={<ScanCalendarFeedButton />}
			/>
		</main>
	)
}
