import { PLANS_PATH, PURCHASE_COPY } from "@carlnotes/contracts/plans"
import { ScanCalendar } from "@carlnotes/core/components/ScanCalendar"
import { SCAN_CALENDAR_TITLE } from "@carlnotes/core/lib/scanCalendarCopy"
import type { ScanCalendarToasts } from "@carlnotes/core/lib/scanCalendarWrites"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { router } from "expo-router"
import { toast } from "sonner-native"
import { PageScreen } from "@/components/layout/PageScreen"
import { ScanCalendarFeedButton } from "@/components/scanCalendar/ScanCalendarFeedDialog"
import { MOBILE_SCAN_CALENDAR_ELEMENTS } from "@/components/scanCalendar/scanCalendarElements"

// the app's toasts: an Undo as a success's action, and See plans on the daily topic limit's error, which the
// calendar offers only if the store sells the user a plan
const MOBILE_SCAN_CALENDAR_TOASTS: ScanCalendarToasts = {
	success: (text, action) =>
		toast.success(text, action && { action: { label: action.label, onClick: action.onPress } }),
	error: (text, offer) =>
		toast.error(text, offer && { action: { label: PURCHASE_COPY.seePlans, onClick: () => router.push(PLANS_PATH) } }),
}

/**
 * Shows the Scan Calendar: the user's Scans and Inspections by day, week and month, as the web page shows them at phone
 * width.
 */
export default function ScanCalendarScreen() {
	// the plans the store sells the user, which the daily topic limit's toast offers
	const { canPurchase } = usePurchaseOffers()
	return (
		<PageScreen title={SCAN_CALENDAR_TITLE} header={false} contentClassName="mt-0 gap-4">
			{/* the calendar, with the feed's button beside its title */}
			<ScanCalendar
				isPhone
				canPurchase={canPurchase}
				toasts={MOBILE_SCAN_CALENDAR_TOASTS}
				elements={MOBILE_SCAN_CALENDAR_ELEMENTS}
				feedButton={<ScanCalendarFeedButton />}
			/>
		</PageScreen>
	)
}
