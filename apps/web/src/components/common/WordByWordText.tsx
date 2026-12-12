import { WordByWordText as SharedWordByWordText } from "@carlnotes/core/components/WordByWordText"
import { cn } from "@carlnotes/nightshift/classNames"
import { NOTE_TEXT_CLASS } from "@carlnotes/nightshift/noteText"
import { ScrollBox } from "./ScrollBox"

function PendingText({ children }: { children: string }) {
	return <span className="pending-note-words">{children}</span>
}

/** Keeps the full note accessible throughout its visual reveal. */
export function WordByWordText({
	children,
	shouldReserveSpace,
	isInline,
	isFullLength,
	wordIntervalMs,
	initialDelayMs,
}: {
	children: string
	shouldReserveSpace?: boolean
	isInline?: boolean
	isFullLength?: boolean
	wordIntervalMs?: number
	initialDelayMs?: number
}) {
	// keep the topic choice inside its existing dialog description
	const words = (
		<SharedWordByWordText
			text={children}
			wordIntervalMs={wordIntervalMs}
			initialDelayMs={initialDelayMs}
			PendingText={PendingText}
		/>
	)
	if (isInline) {
		return words
	}

	// a full-length text grows with its words, and any other scrolls in its bounded box
	const paragraph = <p className={cn(NOTE_TEXT_CLASS, "antialiased")}>{words}</p>
	if (isFullLength) {
		return paragraph
	}
	return (
		<ScrollBox
			shouldShowBorderOnOverflow
			scrollToTopOn={children}
			className={cn("news-note", shouldReserveSpace && "news-note-space")}
		>
			{paragraph}
		</ScrollBox>
	)
}
