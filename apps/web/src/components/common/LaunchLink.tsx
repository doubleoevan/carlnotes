// a standalone link that opens outside the page, with the launch icon after its label
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react"
import type { ComponentProps } from "react"
import { STANDALONE_LINE_LINK_CLASS } from "@/lib/styleClasses"
import { AnchorLink } from "./AnchorLink"

/**
 * Links a docs page, another page of the app, or another site in a new tab.
 */
export function LaunchLink({
	label,
	className,
	...props
}: Omit<ComponentProps<typeof AnchorLink>, "children" | "isNewTab"> & { label: string }) {
	return (
		<AnchorLink
			{...props}
			isNewTab
			className={cn(STANDALONE_LINE_LINK_CLASS, "inline-flex items-center gap-1", className)}
		>
			{label}
			<ExternalLink aria-hidden="true" className="size-3 shrink-0" />
		</AnchorLink>
	)
}
