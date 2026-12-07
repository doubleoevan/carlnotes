// the web's count of the workspaces an Inspection read, which opens their list on a click in a popover drawn like the
// hover tooltips: a link on the repository line, whose list links each workspace to GitHub with the external link icon,
// and a pill on a film or podcast episode card that keeps its click off the card's link
import {
	type InspectionWorkspacesPopoverElements,
	type InspectionWorkspacesVariant,
	InspectionWorkspacesPopover as SharedInspectionWorkspacesPopover,
} from "@carlnotes/core/components/InspectionWorkspacesPopover"
import { toPodcastEpisodePillClass } from "@carlnotes/core/components/PodcastEpisodePill"
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"

// the opener's classes in each variant
const TRIGGER_CLASSES: Record<InspectionWorkspacesVariant, string> = {
	link: STANDALONE_LINK_CLASS,
	pill: toPodcastEpisodePillClass(false, "relative z-10"),
	text: "text-muted-foreground hover:text-foreground text-xs transition-colors",
}

const ELEMENTS: InspectionWorkspacesPopoverElements = {
	Popover: ({ label, title, variant, children }) => (
		<Popover>
			<PopoverTrigger className={TRIGGER_CLASSES[variant]} onClick={(event) => event.stopPropagation()}>
				{label}
			</PopoverTrigger>
			<PopoverContent
				side="bottom"
				sideOffset={8}
				className="w-fit max-w-[min(20rem,var(--radix-popover-content-available-width))] overflow-visible border-0 bg-primary text-primary-foreground text-xs"
				bodyClassName="px-3 py-1.5"
				arrowClassName="fill-primary"
				onClick={(event) => event.stopPropagation()}
			>
				<p className="font-semibold">{title}</p>
				<ul className="mt-1.5 space-y-1">{children}</ul>
			</PopoverContent>
		</Popover>
	),
	Workspace: ({ label, isPath, href }) => (
		<li className={cn(isPath && "font-mono break-all")}>
			{href ? (
				<AnchorLink href={href} className="inline-flex items-center gap-1 hover:underline">
					{label}
					<ExternalLink aria-hidden="true" className="size-3 shrink-0" />
				</AnchorLink>
			) : (
				label
			)}
		</li>
	),
}

/**
 * The count of the workspaces an Inspection read, which opens their list, each linked to its folder on GitHub if the
 * repository's files' url is given, or nothing for the whole repository.
 */
export function InspectionWorkspacesPopover({
	modulePaths,
	variant,
	treeUrl,
}: {
	modulePaths: string[] | null | undefined
	variant: InspectionWorkspacesVariant
	treeUrl?: string
}) {
	return (
		<SharedInspectionWorkspacesPopover
			modulePaths={modulePaths}
			variant={variant}
			treeUrl={treeUrl}
			elements={ELEMENTS}
		/>
	)
}
