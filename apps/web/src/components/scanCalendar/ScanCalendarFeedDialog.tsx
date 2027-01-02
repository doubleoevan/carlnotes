import { authClient } from "@carlnotes/client/authClient"
import { ScanCalendarFeedDialog as SharedScanCalendarFeedDialog } from "@carlnotes/core/components/ScanCalendarFeedDialog"
import { useScanCalendarFeed } from "@carlnotes/core/hooks/useScanCalendarFeed"
import { SCAN_CALENDAR_FEED_COPY } from "@carlnotes/core/lib/scanCalendarCopy"
import { CalendarPlus } from "lucide-react"
import { useState } from "react"
import { podcastFeedDialogElements } from "@/components/podcast/PodcastFeedDialog"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { copyToClipboard } from "@/lib/clipboard"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/lib/styleClasses"

/**
 * Adapts the shared calendar feed dialog to the browser dialog and clipboard.
 */
function ScanCalendarFeedDialog({ onClose }: { onClose: () => void }) {
	// this account's private url
	const { data: session } = authClient().useSession()
	const feed = useScanCalendarFeed(session?.user.id ?? null)
	return (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="sm:max-w-md">
				<DialogTitle>{SCAN_CALENDAR_FEED_COPY.title}</DialogTitle>
				<SharedScanCalendarFeedDialog
					feed={feed}
					onCopy={(feedUrl) => copyToClipboard(feedUrl)}
					elements={podcastFeedDialogElements}
				/>
			</DialogContent>
		</Dialog>
	)
}

/**
 * Shows the calendar header's Subscribe button, which opens the feed dialog.
 */
export function ScanCalendarFeedButton() {
	const [isOpen, setIsOpen] = useState(false)
	return (
		<>
			<Button className={HIGHLIGHTED_PAGE_BUTTON_CLASS} onClick={() => setIsOpen(true)}>
				<CalendarPlus />
				{SCAN_CALENDAR_FEED_COPY.button}
			</Button>
			{isOpen && <ScanCalendarFeedDialog onClose={() => setIsOpen(false)} />}
		</>
	)
}
