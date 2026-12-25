import { useCopyFeedback } from "../hooks/useCopyFeedback"
import type { ScanCalendarFeed } from "../hooks/useScanCalendarFeed"
import { SCAN_CALENDAR_FEED_COPY } from "../lib/scanCalendarCopy"
import type { PodcastFeedDialogElements } from "./PodcastFeedDialog"

/**
 * Composes the calendar feed's private url, its copy button, and its reset confirmation for both apps, from the podcast
 * feed dialog's elements.
 */
export function ScanCalendarFeedDialog({
	feed,
	onCopy,
	elements: { Group, Text, Description, Code, Button, Confirm },
}: {
	feed: ScanCalendarFeed
	onCopy: (feedUrl: string) => Promise<boolean>
	elements: PodcastFeedDialogElements
}) {
	// copy the url: the button says it was copied for a moment while that url shows, and a failed copy says so below
	const { copiedLabel, markCopied } = useCopyFeedback()
	const handleCopy = async (): Promise<void> => {
		const copiedFeedUrl = feed.feedUrl
		if (!copiedFeedUrl) {
			return
		}

		// the button's feedback for the url copied, or the failure's message
		const isCopied = await onCopy(copiedFeedUrl).catch(() => false)
		if (isCopied) {
			markCopied(copiedFeedUrl)
		} else {
			feed.showMessage(SCAN_CALENDAR_FEED_COPY.copyFailed)
		}
	}
	return (
		<>
			{/* what the link does */}
			<Description>{SCAN_CALENDAR_FEED_COPY.description}</Description>

			{/* loading, a failed read, and the last message */}
			{feed.isLoading && <Text className="shimmer-text text-sm">{SCAN_CALENDAR_FEED_COPY.loading}</Text>}
			{!feed.isLoading && !feed.feedUrl && (
				<Text className="text-muted-foreground text-sm">{SCAN_CALENDAR_FEED_COPY.failed}</Text>
			)}
			{feed.message && <Text className="text-muted-foreground text-sm">{feed.message}</Text>}

			{/* the private url, its copy button, and its reset */}
			{feed.feedUrl && (
				<Group className="flex flex-col gap-3">
					<Button variant="default" icon="copy" onPress={() => void handleCopy()}>
						{copiedLabel === feed.feedUrl ? SCAN_CALENDAR_FEED_COPY.copied : SCAN_CALENDAR_FEED_COPY.copy}
					</Button>
					<Group className="border-separator flex flex-col gap-1 border-t pt-2">
						<Code className="text-left text-xs break-all">{feed.feedUrl}</Code>
						<Button variant="ghost" className="self-end" onPress={feed.confirmReset} disabled={feed.isResetting}>
							{SCAN_CALENDAR_FEED_COPY.reset}
						</Button>
					</Group>
				</Group>
			)}

			{/* confirm before the url changes */}
			{feed.isConfirmingReset && (
				<Confirm
					title={SCAN_CALENDAR_FEED_COPY.resetTitle}
					confirmLabel={SCAN_CALENDAR_FEED_COPY.reset}
					cancelLabel={SCAN_CALENDAR_FEED_COPY.keep}
					onConfirm={feed.reset}
					onClose={feed.cancelReset}
				>
					{SCAN_CALENDAR_FEED_COPY.resetDescription}
				</Confirm>
			)}
		</>
	)
}
