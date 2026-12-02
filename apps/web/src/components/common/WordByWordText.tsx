import { WordByWordText as SharedWordByWordText } from "@carlnotes/core/components/WordByWordText"

function PendingText({ children }: { children: string }) {
	return <span className="pending-note-words">{children}</span>
}

/** Keeps the full note accessible throughout its visual reveal. */
export function WordByWordText({ children }: { children: string }) {
	return <SharedWordByWordText text={children} PendingText={PendingText} />
}
