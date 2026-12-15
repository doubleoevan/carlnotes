// the web's repository line elements, which an inspection Topic's header, its podcast episode's header, and its info
// popover share
import type { InspectionRepositoryLineElements } from "@carlnotes/core/components/InspectionRepositoryLine"
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { CommitTooltip } from "./CommitTooltip"
import { InspectionWorkspacesPopover } from "./InspectionWorkspacesPopover"
import { RepositoryHostIcon } from "./inspectionFindingElements"

// each text tone's classes in the repository line: the muted "at"
const LINE_TONE_CLASSES = {
	muted: "text-muted-foreground",
} as const

/**
 * The web's repository line elements, which the header and the info popover show over the byline: one row in small
 * text whose parts wrap from the left one at a time, with the commit in code under its subject's tooltip and the picked
 * workspaces' count as a link that opens their popover.
 */
export const INSPECTION_REPOSITORY_LINE_ELEMENTS: InspectionRepositoryLineElements = {
	Inline: ({ children }) => <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">{children}</p>,
	Part: ({ children }) => <span className="inline-flex max-w-full items-center gap-1.5">{children}</span>,
	HostIcon: RepositoryHostIcon,
	Text: ({ text, tone }) => <span className={LINE_TONE_CLASSES[tone]}>{text}</span>,
	Link: ({ label, href, isCode, showLaunchIcon, tooltip }) => (
		<CommitTooltip subject={tooltip}>
			<AnchorLink
				href={href}
				className={cn(
					STANDALONE_LINK_CLASS,
					"inline-flex min-h-6 items-center",
					isCode && "font-mono",
					showLaunchIcon && "inline-flex min-w-0 items-center gap-1",
				)}
			>
				{showLaunchIcon ? (
					<>
						<span className="min-w-0 wrap-anywhere">{label}</span>
						<ExternalLink aria-hidden="true" className="size-3 shrink-0" />
					</>
				) : (
					label
				)}
			</AnchorLink>
		</CommitTooltip>
	),
	Workspaces: ({ modulePaths, treeUrl }) => (
		<InspectionWorkspacesPopover modulePaths={modulePaths} variant="link" treeUrl={treeUrl} />
	),
}
