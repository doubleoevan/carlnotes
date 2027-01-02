import { JOURNAL_COPY, type JournalCopy } from "@carlnotes/contracts/journalCopy"
import { toScanHistoryCounts } from "@carlnotes/core/components/TopicMemoriesDialog"
import { useRef, useState } from "react"
import { lazyDialog } from "@/lib/lazyDialog"
import { PLAIN_PAGE_BUTTON_CLASS, PLAIN_PAGE_BUTTON_ICON_CLASS } from "@/lib/styleClasses"

const { Dialog: LazyTopicMemoriesDialog, preload: preloadJournal } = lazyDialog(
	async () => (await import("./TopicMemoriesDialog")).TopicMemoriesDialog,
)

type TopicJournalButtonProps = {
	topicId: string
	entryCount: number
	topicMemoryCount?: number
	canRateTopicMemories?: boolean
	// the Journal’s labels for this Topic
	copy?: JournalCopy
	onTopicMemoryRemoved?: () => void
}

/** Places the Journal next to the Brew diary's or Inspection log's count and reads it on open. */
export function TopicJournalButton({
	topicId,
	entryCount,
	topicMemoryCount,
	canRateTopicMemories,
	copy = JOURNAL_COPY,
	onTopicMemoryRemoved,
}: TopicJournalButtonProps) {
	// use the normal dialog's focus behavior and return focus to the Journal button
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<HTMLButtonElement>(null)
	return (
		<>
			{/* The Journal button is independent of the scan history's accordion trigger. */}
			<div className="contents sm:flex sm:items-center sm:justify-end sm:gap-2">
				<span className="whitespace-nowrap text-muted-foreground text-right text-sm">
					{toScanHistoryCounts(entryCount, topicMemoryCount, copy)}
				</span>
				<button
					ref={triggerRef}
					onMouseEnter={preloadJournal}
					onFocus={preloadJournal}
					onTouchStart={preloadJournal}
					type="button"
					aria-haspopup="dialog"
					aria-expanded={isOpen}
					className={PLAIN_PAGE_BUTTON_CLASS}
					onClick={() => setIsOpen(true)}
				>
					<span aria-hidden="true" className={PLAIN_PAGE_BUTTON_ICON_CLASS}>
						{copy.buttonIcon}
					</span>
					{copy.buttonLabel}
				</button>
			</div>
			{isOpen && (
				<LazyTopicMemoriesDialog
					topicId={topicId}
					topicMemoryCount={topicMemoryCount}
					canRateTopicMemories={canRateTopicMemories}
					copy={copy}
					onTopicMemoryRemoved={onTopicMemoryRemoved}
					onClose={() => setIsOpen(false)}
					onReturnFocus={() => triggerRef.current?.focus()}
				/>
			)}
		</>
	)
}
