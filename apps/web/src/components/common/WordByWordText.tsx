import { WordByWordText as SharedWordByWordText } from "@carlnotes/core/components/WordByWordText"
import { cn } from "@carlnotes/nightshift/classNames"
import { ScrollBox } from "./ScrollBox"

function PendingText({ children }: { children: string }) {
	return <span className="pending-note-words">{children}</span>
}

/** Keeps the full note accessible throughout its visual reveal. */
export function WordByWordText({ children, shouldReserveSpace }: { children: string; shouldReserveSpace?: boolean }) {
	return (
		<ScrollBox
			shouldShowBorderOnOverflow
			scrollToTopOn={children}
			className={cn("news-note", shouldReserveSpace && "news-note-space")}
		>
			<p className="font-display antialiased leading-relaxed tracking-wide">
				<SharedWordByWordText text={children} PendingText={PendingText} />
			</p>
		</ScrollBox>
	)
}
