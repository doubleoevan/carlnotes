// the web's Inspection Finding row and popup: a numbered row like a Topic finding's that opens the popup in a popover,
// the repository host's icon in the favicon's chip, and the popup's heading, metadata line, sections, text, links,
// buttons, and rating
import type { InspectionFindingInfoElements } from "@carlnotes/core/components/InspectionFindingInfo"
import type { InspectionFindingsListElements } from "@carlnotes/core/components/InspectionFindingsList"
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react"
import { type ComponentProps, type ReactNode, useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { BrandIcon } from "@/components/common/BrandIcon"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { HOST_ICON_CHIP_CLASS, HostGlobe } from "@/components/common/HostFavicon"
import { WEB_RADIO_GROUP_ELEMENTS } from "@/components/dashboard/dashboardElements"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/primitives/dialog"
import {
	Popover,
	PopoverAnchor,
	PopoverCloseButton,
	PopoverContent,
	PopoverTrigger,
} from "@/components/primitives/popover"
import { RatingWithFeedback } from "@/components/primitives/rating-with-feedback"
import { toTopicFindingTitleClass } from "@/components/topic/TopicFindingSummary"
import { TopicInfoSection } from "@/components/topic/TopicInfoSection"
import {
	DASHED_ROW_CLASS,
	INFO_CARD_SECTIONS_CLASS,
	LIST_ROW_HIGHLIGHTED_CLASS,
	LIST_ROW_HOVER_CLASS,
	METADATA_LINE_CLASS,
	POPOVER_HEADING_CLASS,
	POPOVER_PANEL_CLASS,
	RANK_SLOT_CLASS,
	ROW_METADATA_LINE_CLASS,
	STANDALONE_LINK_CLASS,
} from "@/lib/styleClasses"
import { CommitTooltip } from "./CommitTooltip"

// each text tone's classes: the finding's prose, a muted note, and an error
const TEXT_TONE_CLASSES = {
	body: "text-sm",
	muted: "text-muted-foreground text-sm",
	error: "text-destructive text-sm",
} as const

/**
 * The repository host's icon in the favicon's round chip: GitHub's logo for github.com, and the globe for any other.
 */
export function RepositoryHostIcon({ host }: { host: string }) {
	return (
		<span className={HOST_ICON_CHIP_CLASS}>
			{host === "github.com" ? <BrandIcon brand="github" className="size-3 text-neutral-900" /> : <HostGlobe />}
		</span>
	)
}

/**
 * The popover of an Inspection Finding's popup, at the row's right edge as a Topic finding's note is, with its close
 * button and its heading, as "Performance issue". A click inside stops before the row, which would open it again.
 */
export function InspectionFindingPopoverContent({ heading, children }: { heading: string; children: ReactNode }) {
	return (
		<PopoverContent onClick={(event) => event.stopPropagation()} align="end" className={POPOVER_PANEL_CLASS}>
			<PopoverCloseButton />
			<h2 className={POPOVER_HEADING_CLASS}>{heading}</h2>
			<div className="flex flex-col gap-2">{children}</div>
		</PopoverContent>
	)
}

/**
 * The popup's elements: the Topic finding's heading with the title linked out to the lines, the host's icon and the
 * texts under it, the info sections, the standard buttons, the Dashboard's radio buttons, the rating, and the standard
 * dialog that confirms a dismissal.
 */
export const INSPECTION_FINDING_INFO_ELEMENTS: InspectionFindingInfoElements = {
	// Keep status, issue type, commit and playback together below the title.
	Heading: ({ title, href, host, pills, children }) => (
		<div className="mb-3">
			<div className="flex flex-col items-start gap-1">
				<div className="flex min-w-0 items-start gap-1.5">
					<span className="mt-px">
						<RepositoryHostIcon host={host} />
					</span>
					<AnchorLink
						href={href}
						isUserContent
						className={cn(STANDALONE_LINK_CLASS, "inline-flex min-h-6 items-center gap-1 text-sm font-semibold")}
					>
						{title}
						<ExternalLink className="mt-0.5 size-3.5 shrink-0" />
					</AnchorLink>
				</div>
				<div className={METADATA_LINE_CLASS}>
					{children}
					{pills}
				</div>
			</div>
		</div>
	),
	// the host's icon and the source's name if a host is given, and "at" and the commit under its subject's tooltip,
	// which wrap together after the last text
	Metadata: ({ host, sourceName = host, sourceHref, texts, commit }) => (
		<>
			{host && <RepositoryHostIcon host={host} />}
			{sourceHref && sourceName && (
				<>
					<AnchorLink
						href={sourceHref}
						isUserContent
						onClick={(event) => event.stopPropagation()}
						className="hover:underline"
					>
						{sourceName}
					</AnchorLink>
					{texts.length > 0 && <span aria-hidden="true">·</span>}
				</>
			)}
			<DotSeparatedTexts texts={sourceName && !sourceHref ? [sourceName, ...texts] : texts} />
			{commit && (
				<span className="-ml-0.5 whitespace-nowrap">
					{"at "}
					<CommitTooltip subject={commit.subject}>
						<AnchorLink
							href={commit.url}
							className={cn(STANDALONE_LINK_CLASS, "inline-flex min-h-6 items-center font-mono")}
						>
							{commit.label}
						</AnchorLink>
					</CommitTooltip>
				</span>
			)}
		</>
	),
	// the info card's dashed lines between the sections, each block with the section's padding
	Sections: ({ children }) => (
		<div className={cn(INFO_CARD_SECTIONS_CLASS, "*:py-3 *:first:pt-0 *:last:pb-0")}>{children}</div>
	),
	Section: ({ label, children }) => <TopicInfoSection label={label}>{children}</TopicInfoSection>,
	Text: ({ text, tone }) => <p className={TEXT_TONE_CLASSES[tone]}>{text}</p>,
	Link: ({ label, href }) => (
		<AnchorLink href={href} className={cn(STANDALONE_LINK_CLASS, "block w-fit text-sm break-all")}>
			{label}
		</AnchorLink>
	),
	Inline: ({ children }) => <div className="flex flex-wrap items-center gap-2">{children}</div>,
	Actions: ({ children }) => <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>,
	// the buttons at the size of the Fix Prompt's Copy, which share its row
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button variant={variant} disabled={isDisabled} onClick={onPress} className="w-fit">
			{label}
		</Button>
	),
	RadioGroup: WEB_RADIO_GROUP_ELEMENTS,
	Rating: RatingWithFeedback,
	DismissDialog: ({ title, description, onClose, children }) => (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className="flex flex-col gap-4 sm:max-w-md">
				<DialogTitle>{title}</DialogTitle>
				<DialogDescription>{description}</DialogDescription>
				{children}
			</DialogContent>
		</Dialog>
	),
}

/**
 * One finding's row, as a Topic finding's is: its number, its title, which is the popup's trigger for a keyboard, and
 * the line under it. A click anywhere else on the row opens the popup too, and the pills stop their own clicks.
 */
export function InspectionFindingRow({
	rank,
	isFirst,
	title,
	isMuted,
	isHighlighted,
	metadata,
	heading,
	info,
}: ComponentProps<InspectionFindingsListElements["Row"]>) {
	const [isInfoOpen, setIsInfoOpen] = useState(false)
	return (
		<Popover open={isInfoOpen} onOpenChange={setIsInfoOpen}>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: reachable by keyboard through the title trigger */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut over children that have the semantics */}
			<div
				onClick={() => setIsInfoOpen(true)}
				className={cn(
					DASHED_ROW_CLASS,
					LIST_ROW_HOVER_CLASS,
					"group flex cursor-pointer",
					// the page's first row sits under the counts, not as the list's first child, so it hides its dashed line
					// itself
					isFirst && "after:hidden",
					isHighlighted && LIST_ROW_HIGHLIGHTED_CLASS,
				)}
			>
				{/* the number, then the title and the line under it, clear of the number's slot */}
				<span className={cn("text-muted-foreground", RANK_SLOT_CLASS)} aria-hidden="true">
					<span className="font-display text-sm tabular-nums">{rank}</span>
				</span>
				<div className="min-w-0 flex-1 py-3 pr-3 pl-9">
					<PopoverTrigger asChild>
						<button type="button" className={cn("line-clamp-2 text-left text-sm", toTopicFindingTitleClass(isMuted))}>
							{title}
						</button>
					</PopoverTrigger>
					<div className={ROW_METADATA_LINE_CLASS}>{metadata}</div>
				</div>

				{/* the popup, anchored off the row's right edge */}
				<PopoverAnchor className="pointer-events-none absolute top-1.5 right-1 size-11 sm:size-8" />
				{isInfoOpen && <InspectionFindingPopoverContent heading={heading}>{info}</InspectionFindingPopoverContent>}
			</div>
		</Popover>
	)
}
