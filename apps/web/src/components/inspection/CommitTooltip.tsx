// a commit's subject, the first line of its message, in a tooltip over the commit's link or line, drawn like every
// hover tooltip
import type { ReactElement } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"

/**
 * Shows a commit's subject on hover over the commit's link or line, or the link or line alone for a commit with no
 * subject.
 */
export function CommitTooltip({ subject, children }: { subject: string | null | undefined; children: ReactElement }) {
	if (!subject) {
		return children
	}
	return (
		<Tooltip>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent className="max-w-xs">{subject}</TooltipContent>
		</Tooltip>
	)
}
