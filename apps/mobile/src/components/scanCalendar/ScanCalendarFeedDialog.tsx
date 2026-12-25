import { authClient } from "@carlnotes/client/authClient"
import { ScanCalendarFeedDialog as SharedScanCalendarFeedDialog } from "@carlnotes/core/components/ScanCalendarFeedDialog"
import { useScanCalendarFeed } from "@carlnotes/core/hooks/useScanCalendarFeed"
import { SCAN_CALENDAR_FEED_COPY } from "@carlnotes/core/lib/scanCalendarCopy"
import * as Clipboard from "expo-clipboard"
import { CalendarPlus } from "lucide-react-native"
import { useState } from "react"
import { Sheet } from "@/components/common/Sheet"
import { podcastFeedDialogElements } from "@/components/podcast/PodcastFeedDialog"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { HIGHLIGHTED_PAGE_BUTTON_CLASS } from "@/pageButtonClasses"

/**
 * Adapts the shared calendar feed dialog to a sheet and the device clipboard.
 */
function ScanCalendarFeedDialog({ onClose }: { onClose: () => void }) {
	// this account's private url
	const { data: session } = authClient().useSession()
	const feed = useScanCalendarFeed(session?.user.id ?? null)
	return (
		<Sheet title={SCAN_CALENDAR_FEED_COPY.title} onClose={onClose}>
			<SharedScanCalendarFeedDialog
				feed={feed}
				onCopy={(feedUrl) => Clipboard.setStringAsync(feedUrl)}
				elements={podcastFeedDialogElements}
			/>
		</Sheet>
	)
}

/**
 * Shows the calendar header's Subscribe button, which opens the feed sheet.
 */
export function ScanCalendarFeedButton() {
	const [isOpen, setIsOpen] = useState(false)
	return (
		<>
			<Button
				className={HIGHLIGHTED_PAGE_BUTTON_CLASS}
				accessibilityLabel={SCAN_CALENDAR_FEED_COPY.button}
				onPress={() => setIsOpen(true)}
			>
				<Icon as={CalendarPlus} className="size-4" />
				<Text>{SCAN_CALENDAR_FEED_COPY.button}</Text>
			</Button>
			{isOpen && <ScanCalendarFeedDialog onClose={() => setIsOpen(false)} />}
		</>
	)
}
