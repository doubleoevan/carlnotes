import { readFixPrompt } from "@carlnotes/client/fixPromptClient"
// the web's repository line and findings list on an inspection Topic's page: the line as the header's description, and
// the list in the page's collapsible section, in a card like the Topic findings' with the page numbers under it, with
// the status menu at the card's top left, whose rows check like search's filters, and each finding's row opening its
// popup with its Fix Prompt. the same list shows in an inspection Topic's row on the Topics page, in the card alone
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { RenderFixPrompt } from "@carlnotes/core/components/InspectionFindingInfo"
import type { InspectionFindingsListElements } from "@carlnotes/core/components/InspectionFindingsList"
import type { InspectionReadmeBadgeElements } from "@carlnotes/core/components/InspectionReadmeBadge"
import type { InspectionRepositoryActionsElements } from "@carlnotes/core/components/InspectionRepositoryActions"
import {
	type InspectionFeedTopic,
	InspectionTopicFindings as SharedInspectionTopicFindings,
} from "@carlnotes/core/components/InspectionTopicFindings"
import {
	type InspectionTopicSectionElements,
	InspectionTopicSection as SharedInspectionTopicSection,
} from "@carlnotes/core/components/InspectionTopicSection"
import { INSPECTION_README_BADGE_FRAME_CLASS } from "@carlnotes/core/lib/inspectionReadmeBadge"
import { cn } from "@carlnotes/nightshift/classNames"
import { X } from "lucide-react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { AnchorLink } from "@/components/common/AnchorLink"
import { COPY_FORMATS_DIALOG_ELEMENTS } from "@/components/common/copyFormatsDialogElements"
import { PodcastEpisodeChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Badge } from "@/components/primitives/badge"
import { Button } from "@/components/primitives/button"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { useIsVisible } from "@/hooks/useIsVisible"
import { RESOURCE_LIST_CARD_CLASS } from "@/lib/styleClasses"
import { FixPromptPanel } from "./FixPromptDialog"
import { InspectionFilter } from "./InspectionFilter"
import { INSPECTION_LOG_ELEMENTS } from "./InspectionLog"
import { InspectionReportButton } from "./InspectionReportCard"
import { INSPECTION_FINDING_INFO_ELEMENTS, InspectionFindingRow } from "./inspectionFindingElements"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "./NewInspectionDialog"

// each text tone's classes in the list's card: a muted line and an error
const TEXT_TONE_CLASSES = {
	muted: "text-muted-foreground text-sm",
	error: "text-destructive text-sm",
} as const

// the findings list's card, like the Topic findings' card
const FINDINGS_CARD_CLASS = cn(RESOURCE_LIST_CARD_CLASS, "flex flex-col p-1")

/**
 * The web's findings list elements: the Topic findings' card, with the status menu and the counts over the rows, and each
 * row opening its popup. The section keeps its content in the html while closed, so a crawler reads every finding.
 */
export const INSPECTION_FINDINGS_LIST_ELEMENTS: InspectionFindingsListElements = {
	Section: ({ title, titleAside, children, after }) => (
		<CollapsibleSection
			value="inspection-findings"
			title={title}
			titleAside={titleAside}
			isContentKept
			hasClosedDivider
		>
			<div className={FINDINGS_CARD_CLASS}>{children}</div>
			{after}
		</CollapsibleSection>
	),
	// Keep Report at the right and move counts below the controls on narrow screens.
	TopRow: ({ start, line, end }) => (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-2 pb-1">
			{start}
			{line && <p className={cn(TEXT_TONE_CLASSES.muted, "max-sm:order-last max-sm:basis-full")}>{line}</p>}
			<div className="ml-auto flex items-center gap-2">{end}</div>
		</div>
	),
	// the subject's tag with its x, which shows every subject
	SubjectTag: ({ label, clearLabel, onClear }) => (
		<div className="px-3 pb-1">
			<Badge variant="secondary" className="gap-1 pr-1">
				{label}
				<button
					type="button"
					aria-label={clearLabel}
					onClick={onClear}
					className="cursor-pointer rounded-full hover:opacity-75"
				>
					<X className="size-3" />
				</button>
			</Badge>
		</div>
	),
	MultiSelect: InspectionFilter,
	Text: ({ text, tone }) => <p className={cn(TEXT_TONE_CLASSES[tone], "px-3 py-2")}>{text}</p>,
	Pagination: INSPECTION_LOG_ELEMENTS.Pagination,
	Loading: () => <CoffeeLoading className="min-h-24 text-base" />,
	Row: InspectionFindingRow,
	info: INSPECTION_FINDING_INFO_ELEMENTS,
}

/**
 * The findings list elements in an inspection Topic's row on the Topics page: the card alone, where a Topic's findings
 * card sits, with no collapsible section around it. The issue page numbers sit inside the card, so the section's page
 * numbers under its last row never stack with them.
 */
export const INSPECTION_TOPIC_FINDINGS_ELEMENTS: InspectionFindingsListElements = {
	...INSPECTION_FINDINGS_LIST_ELEMENTS,
	Section: ({ children, after }) => (
		<div className={FINDINGS_CARD_CLASS}>
			{children}
			{after && <div className="pb-2">{after}</div>}
		</div>
	),
}

// the latest podcast episode's pills on a finding that its chapter narrates
function renderChapterPill(podcastEpisode: PodcastEpisode, chapter: PodcastEpisodeChapter) {
	return <PodcastEpisodeChapterPill podcastEpisode={podcastEpisode} chapter={chapter} className="shrink-0" />
}

// a finding's Fix Prompt in its popup, which loads once the popup opens, with the finding's buttons
function toRenderFixPrompt(topicId: string): RenderFixPrompt {
	return (finding, findingActions, packageChangeActionId) => (
		<FixPromptPanel
			requests={
				packageChangeActionId
					? { readFixPrompt: (options) => readFixPrompt({ ...options, packageChangeActionId }) }
					: undefined
			}
			topicId={topicId}
			inspectionFindingId={finding.id}
			findingActions={findingActions}
		/>
	)
}

/**
 * The web's elements for the lines above the findings: a row of small buttons, and the new inspection dialog's lines.
 */
export const INSPECTION_REPOSITORY_ACTIONS_ELEMENTS: InspectionRepositoryActionsElements = {
	Inline: ({ children }) => <div className="flex flex-wrap items-center gap-2 pb-2">{children}</div>,
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button size="sm" variant={variant} disabled={isDisabled} onClick={onPress}>
			{label}
		</Button>
	),
	connectGithub: NEW_INSPECTION_DIALOG_ELEMENTS.connectGithub,
	Line: NEW_INSPECTION_DIALOG_ELEMENTS.Line,
}

// the copy dialog's elements and the badge that opens it
export const INSPECTION_README_BADGE_ELEMENTS: InspectionReadmeBadgeElements = {
	...COPY_FORMATS_DIALOG_ELEMENTS,
	Trigger: ({ imageUrl, label, onPress }) => (
		<button
			type="button"
			aria-label={label}
			onClick={onPress}
			className="shrink-0 cursor-pointer rounded-sm py-2 hover:opacity-80"
		>
			<span className={cn("block", INSPECTION_README_BADGE_FRAME_CLASS)}>
				<img src={imageUrl} alt="" height={20} className="h-5" />
			</span>
		</button>
	),
}

const INSPECTION_TOPIC_ELEMENTS = {
	readmeBadge: INSPECTION_README_BADGE_ELEMENTS,
	repositoryActions: INSPECTION_REPOSITORY_ACTIONS_ELEMENTS,
	findingsList: INSPECTION_FINDINGS_LIST_ELEMENTS,
} satisfies InspectionTopicSectionElements

/**
 * An inspection Topic's pause and failure lines and its findings list on its page, under its podcast in place of the
 * Findings feed, with the latest podcast episode's pills on each finding a chapter narrates, the Fix Prompt in each
 * popup that offers it, the Inspection report button in the list's top right corner once the Topic has a report card,
 * whose Fix all is the page's export.
 */
export function InspectionTopicSection({
	topic,
	onReloadTopicPage,
}: {
	topic: TopicResponse
	onReloadTopicPage: () => void | Promise<void>
}) {
	return (
		<SharedInspectionTopicSection
			topic={topic}
			onReloadTopicPage={onReloadTopicPage}
			renderChapterPill={renderChapterPill}
			renderFixPrompt={toRenderFixPrompt(topic.id)}
			renderReportButton={(reportCardProps) => <InspectionReportButton topic={topic} {...reportCardProps} />}
			elements={INSPECTION_TOPIC_ELEMENTS}
		/>
	)
}

/** Show the shared Report button and issue list in a Topics feed row. */
export function InspectionTopicFindings({ topic }: { topic: InspectionFeedTopic }) {
	// Keep an offscreen feed row from requesting a page of private findings until the reader approaches it.
	const { ref, isVisible } = useIsVisible<HTMLDivElement>("480px 0px")
	if (!isVisible) {
		return (
			<div ref={ref} className={FINDINGS_CARD_CLASS}>
				{/* Without JavaScript the observer never fires, so keep the inspection reachable. */}
				<AnchorLink
					href={toTopicPath(topic)}
					className="text-link flex min-h-24 items-center justify-center text-sm hover:underline"
				>
					Open inspection
				</AnchorLink>
			</div>
		)
	}
	return (
		<SharedInspectionTopicFindings
			topic={topic}
			renderChapterPill={renderChapterPill}
			renderFixPrompt={toRenderFixPrompt(topic.id)}
			renderReportButton={(reportCardProps) => <InspectionReportButton topic={topic} {...reportCardProps} />}
			elements={INSPECTION_TOPIC_FINDINGS_ELEMENTS}
		/>
	)
}
