// the shimmering "Carl is ___" line shown while carl works on a reply, a scan, or source suggestions
import {
	ThinkingLine as SharedThinkingLine,
	type ThinkingLineProps,
	type ThinkingLineTextProps,
} from "@carlnotes/core/components/ThinkingLine"
import { cn } from "@carlnotes/nightshift/classNames"

/**
 * Shows one "Carl is ___" shimmer line, dealt once so a re-render never swaps it.
 */
export function ThinkingLine({ className }: Pick<ThinkingLineProps, "className">) {
	return <SharedThinkingLine Text={ThinkingText} className={className} />
}

// the server and browser draw independently from the shuffled phrases. Keep the server's line during hydration
function ThinkingText({ children, className }: ThinkingLineTextProps) {
	return (
		<span className={cn("shimmer-text", className)} suppressHydrationWarning>
			{children}
		</span>
	)
}
