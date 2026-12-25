import { createFileRoute } from "@tanstack/react-router"
import { ScanCalendarPage } from "@/pages/ScanCalendarPage"

// the Scan Calendar, the signed-in user's Scans and Inspections
export const Route = createFileRoute("/_layout/_signedIn/calendar")({
	component: ScanCalendarPage,
})
