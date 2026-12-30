import {
	type ReadingCardElements,
	type ReadingCardProps,
	ReadingCard as SharedReadingCard,
} from "@carlnotes/core/components/ReadingCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { type ComponentProps, useLayoutEffect } from "react"
import { MoreButton } from "@/components/topic/MoreButton"
import { useScrollRegionTabStop } from "@/hooks/useScrollRegionTabStop"
import { HIGHLIGHT_SCROLLBAR_CLASS, INFO_CARD_CLASS, SCROLL_REGION_FOCUS_CLASS } from "@/lib/styleClasses"

/**
 * Use the same bounded reader for episode transcripts and published Skills.
 */
export function ReadingCard(props: ReadingCardProps) {
	return <SharedReadingCard {...props} elements={READING_CARD_ELEMENTS} />
}

const READING_CARD_ELEMENTS: ReadingCardElements = { Frame: ReadingFrame, More: MoreButton }

// Leave the full text visible without scripting and make the expanded region keyboard scrollable.
function ReadingFrame({
	children,
	isExpanded,
	onOverflowChange,
	onExpand,
}: ComponentProps<ReadingCardElements["Frame"]>) {
	const { ref, tabIndex } = useScrollRegionTabStop<HTMLDivElement>()
	const hasOverflow = tabIndex === 0
	useLayoutEffect(() => {
		if (!isExpanded && ref.current) {
			ref.current.scrollTop = 0
			// A collapse can precede the observer update. Keep focus on the toggle during that frame.
			onOverflowChange(hasOverflow || ref.current.scrollHeight > ref.current.clientHeight)
		}
	}, [isExpanded, onOverflowChange, hasOverflow, ref])

	return (
		<div className={cn(INFO_CARD_CLASS, "p-0")}>
			<div
				ref={ref}
				tabIndex={isExpanded ? tabIndex : undefined}
				onFocusCapture={(event) => {
					// Reveal a link before the keyboard moves into the fade.
					const frame = event.currentTarget
					const frameBounds = frame.getBoundingClientRect()
					const focusedBottom = event.target.getBoundingClientRect().bottom - frameBounds.top + frame.scrollTop
					if (!isExpanded && hasOverflow && focusedBottom > frameBounds.height * 0.6) {
						onExpand()
					}
				}}
				className={cn(
					"rounded-lg p-5",
					isExpanded
						? ["max-h-160 overflow-y-auto", HIGHLIGHT_SCROLLBAR_CLASS, SCROLL_REGION_FOCUS_CLASS]
						: [
								"scripted:max-h-80 scripted:overflow-hidden",
								hasOverflow && "scripted:[mask-image:linear-gradient(to_bottom,black_60%,transparent)]",
							],
				)}
			>
				{children}
			</div>
		</div>
	)
}
