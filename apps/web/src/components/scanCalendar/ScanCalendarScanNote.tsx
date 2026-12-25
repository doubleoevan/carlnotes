import type { ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { useScanCalendarScanNote } from "@carlnotes/core/hooks/useScanCalendarScanNote"
import { SCAN_CALENDAR_SCAN_NOTE_UNAVAILABLE_TEXT } from "@carlnotes/core/lib/scanCalendarCopy"
import { cn } from "@carlnotes/nightshift/classNames"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { TopicScanFailure } from "@/components/topic/TopicScanFailure"
import { TopicScanRecap } from "@/components/topic/TopicScanRecap"
import { toNotesMarkdown } from "@/lib/notesMarkdown"
import { SECTION_LABEL_CLASS } from "@/lib/styleClasses"

/**
 * Shows a past Scan's note as its calendar entry opens it: why a failed Scan failed, and the recap the Scan history
 * shows with the Scan's findings.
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
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="sm:max-w-lg">
				{/* the dialog's name for a screen reader */}
				<DialogTitle className="sr-only">{topic.name}</DialogTitle>
				{scanNote && topicPage ? (
					<div>
						{/* why a failed Scan failed, above the recap */}
						{scanNote.scan.status === "failed" && (
							<div className="mb-3">
								<div className={cn(SECTION_LABEL_CLASS, "mb-1")}>Failed</div>
								<TopicScanFailure error={scanNote.scan.error} />
							</div>
						)}
						<TopicScanRecap
							isHistory
							scan={{ ...scanNote.scan, ...scanNote }}
							allowedUrls={new Set(topicPage.findings.map((finding) => finding.url))}
							findings={findings}
							copyMarkdown={toNotesMarkdown({
								topicId: topic.id,
								topicName: topic.name,
								prompt: topicPage.prompt,
								note: scanNote.scanSummary,
								findings,
							})}
						/>
					</div>
				) : isUnavailable ? (
					<p className="text-muted-foreground text-sm">{SCAN_CALENDAR_SCAN_NOTE_UNAVAILABLE_TEXT}</p>
				) : (
					<CoffeeLoading className="min-h-24 text-base" />
				)}
			</DialogContent>
		</Dialog>
	)
}
