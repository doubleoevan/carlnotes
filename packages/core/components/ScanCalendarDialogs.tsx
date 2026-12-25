// what opens over the Scan Calendar: the dialog a drop opens to ask whether it moves the one slot or them all, and a
// past Scan's note
import type { ScanCalendarActions } from "../hooks/useScanCalendarActions"
import {
	SCAN_CALENDAR_MOVE_CHOICE_TITLE,
	toMoveAllLabel,
	toMoveChoiceText,
	toPastMoveAllText,
	toScheduledSlotHeading,
} from "../lib/scanCalendarCopy"
import type { ScanCalendarElements } from "./ScanCalendar"

/**
 * Shows the drop's dialog while a drop waits on it, and the note of the past Scan the schedule card opened.
 */
export function ScanCalendarDialogs({
	actions,
	elements: { Confirm, ScanNote },
}: {
	actions: ScanCalendarActions
	elements: ScanCalendarElements
}) {
	const { pendingMove, scanNoteEntry } = actions
	const isNextScheduledSlot = pendingMove?.topic.nextEntry?.id === pendingMove?.entry.id
	return (
		<>
			{/* the drop's question: the one slot, them all, or neither, and for a time that has passed them all or neither */}
			{pendingMove && (
				<Confirm
					title={SCAN_CALENDAR_MOVE_CHOICE_TITLE}
					confirmLabel={toMoveAllLabel(pendingMove.entry.kind)}
					confirmVariant="default"
					alternateLabel={
						pendingMove.canMoveOne ? toScheduledSlotHeading(pendingMove.entry.kind, isNextScheduledSlot) : undefined
					}
					cancelLabel="Cancel"
					isCancelAtStart
					onConfirm={() => actions.moveAll(pendingMove, pendingMove.movedTo)}
					onAlternate={pendingMove.canMoveOne ? () => actions.moveOne(pendingMove, pendingMove.movedTo) : undefined}
					onClose={actions.cancelMove}
				>
					{pendingMove.canMoveOne
						? toMoveChoiceText(pendingMove.entry.kind, isNextScheduledSlot, pendingMove.movedTo)
						: toPastMoveAllText(pendingMove.entry.kind, pendingMove.movedTo)}
				</Confirm>
			)}

			{/* a past Scan's note */}
			{scanNoteEntry?.entry.scanId && (
				<ScanNote scanId={scanNoteEntry.entry.scanId} topic={scanNoteEntry.topic} onClose={actions.closeScanNote} />
			)}
		</>
	)
}
