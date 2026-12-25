import type { ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { useScanCalendarScanNote } from "@carlnotes/core/hooks/useScanCalendarScanNote"
import { SCAN_CALENDAR_SCAN_NOTE_UNAVAILABLE_TEXT } from "@carlnotes/core/lib/scanCalendarCopy"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { Sheet } from "@/components/common/Sheet"
import { Text } from "@/components/primitives/text"
import { TopicScanRecap } from "@/components/topic/TopicScanRecap"

/**
 * Shows a past Scan's note in a native sheet, as its calendar entry opens it: the recap the Scan history shows with
 * the Scan's findings, which says why a failed Scan failed.
 */
export function ScanCalendarScanNote({
	scanId,
	topic,
	onClose,
}: {
	scanId: string
	topic: ScanCalendarTopic
	onClose: () => void
}) {
	// the Scan's note, and the Topic's page read for the Scan's findings and the links the note may show
	const { scanNote, topicPage, findings, isUnavailable } = useScanCalendarScanNote({ scanId, topicId: topic.id })
	return (
		<Sheet title={topic.name} onClose={onClose}>
			{scanNote && topicPage ? (
				<TopicScanRecap isHistory scan={{ ...scanNote.scan, ...scanNote }} topic={topicPage} findings={findings} />
			) : isUnavailable ? (
				<Text className="text-sm text-muted-foreground">{SCAN_CALENDAR_SCAN_NOTE_UNAVAILABLE_TEXT}</Text>
			) : (
				<CoffeeLoading className="py-16" />
			)}
		</Sheet>
	)
}
