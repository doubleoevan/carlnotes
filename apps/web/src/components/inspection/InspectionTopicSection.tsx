// the web's repository line and findings list on an inspection Topic's page: the line as the header's description, and
// the list in the page's collapsible section, in a card like the Topic findings' with the page numbers under it, with
// the status menu at the card's top left, whose rows check like search's filters, and each finding's row opening its
// popup with its Fix Prompt. the same list shows in an inspection Topic's row on the Topics page, in the card alone
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import type { TopicFeed, TopicResponse } from "@carlnotes/contracts/topics"
import type { RenderFixPrompt } from "@carlnotes/core/components/InspectionFindingInfo"
import type {
	InspectionFindingsListElements,
	MultiSelectProps,
	RenderFixPromptExport,
} from "@carlnotes/core/components/InspectionFindingsList"
import type { InspectionRepositoryActionsElements } from "@carlnotes/core/components/InspectionRepositoryActions"
import { InspectionTopicFindings as SharedInspectionTopicFindings } from "@carlnotes/core/components/InspectionTopicFindings"
import {
	type InspectionTopicSectionElements,
	InspectionTopicSection as SharedInspectionTopicSection,
} from "@carlnotes/core/components/InspectionTopicSection"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, ChevronDown, SlidersHorizontal, X } from "lucide-react"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { PodcastEpisodeChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Badge } from "@/components/primitives/badge"
import { Button } from "@/components/primitives/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { SELECT_TRIGGER_CLASS } from "@/components/primitives/select"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { useIsVisible } from "@/hooks/useIsVisible"
import { MENU_OPTION_CLASS, MENU_OPTION_SELECTED_CLASS, RESOURCE_LIST_CARD_CLASS } from "@/lib/styleClasses"
import { FixPromptExportButton } from "./FixPromptButton"
import { FixPromptPanel } from "./FixPromptDialog"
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
	Section: ({ title, children, after }) => (
		<CollapsibleSection value="inspection-findings" title={title} isContentKept hasClosedDivider>
			<div className={FINDINGS_CARD_CLASS}>{children}</div>
			{after}
		</CollapsibleSection>
	),
	// the status menu at the left with the counts beside it, which drop under the row on a phone, and the export or the
	// report button at the right, inset like the rows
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
	MultiSelect: FindingStatusMultiSelect,
	Text: ({ text, tone }) => <p className={cn(TEXT_TONE_CLASSES[tone], "px-3 py-2")}>{text}</p>,
	Pagination: INSPECTION_LOG_ELEMENTS.Pagination,
	Loading: () => <CoffeeLoading className="min-h-24 text-base" />,
	Row: InspectionFindingRow,
	info: INSPECTION_FINDING_INFO_ELEMENTS,
}

/**
 * The findings list elements in an inspection Topic's row on the Topics page: the card alone with its page numbers under
 * it, where a Topic's findings card sits, with no collapsible section around it.
 */
const INSPECTION_TOPIC_FINDINGS_ELEMENTS: InspectionFindingsListElements = {
	...INSPECTION_FINDINGS_LIST_ELEMENTS,
	Section: ({ children, after }) => (
		<>
			<div className={FINDINGS_CARD_CLASS}>{children}</div>
			{after}
		</>
	),
}

// the latest podcast episode's pills on a finding that its chapter narrates
function renderChapterPill(podcastEpisode: PodcastEpisode, chapter: PodcastEpisodeChapter) {
	return <PodcastEpisodeChapterPill podcastEpisode={podcastEpisode} chapter={chapter} className="shrink-0" />
}

// a finding's Fix Prompt in its popup, which loads once the popup opens, with the finding's buttons
function toRenderFixPrompt(topicId: string): RenderFixPrompt {
	return (finding, findingActions) => (
		<FixPromptPanel topicId={topicId} inspectionFindingId={finding.id} findingActions={findingActions} />
	)
}

// the export of every open issue of the subject shown, which loads once its dialog opens
function toRenderFixPromptExport({ id, name }: Pick<TopicResponse, "id" | "name">): RenderFixPromptExport {
	return (exportScope) => <FixPromptExportButton topicId={id} topicName={name} {...exportScope} />
}

/**
 * The status menu: a small select's button with search's filter icon and its word, which reads out the checked choices,
 * and a popover under it of rows that check like search's filters, which stays open as each row is checked or unchecked.
 */
function FindingStatusMultiSelect({ label, buttonLabel, valueLabel, values, choices, onToggle }: MultiSelectProps) {
	return (
		<Popover>
			<PopoverTrigger data-size="sm" aria-label={`${buttonLabel}: ${valueLabel}`} className={SELECT_TRIGGER_CLASS}>
				<SlidersHorizontal className="text-muted-foreground size-4" />
				<span>{buttonLabel}</span>
				<ChevronDown className="size-4 opacity-50" />
			</PopoverTrigger>
			<PopoverContent align="start" className="w-44" bodyClassName="p-1">
				<fieldset aria-label={label}>
					{choices.map((choice) => {
						const isChecked = values.includes(choice.value)
						return (
							<button
								key={choice.value}
								type="button"
								aria-pressed={isChecked}
								onClick={() => onToggle(choice.value)}
								className={cn(MENU_OPTION_CLASS, isChecked && MENU_OPTION_SELECTED_CLASS)}
							>
								<span className="flex-1 text-left">{choice.label}</span>
								{isChecked && <Check className="size-4" />}
							</button>
						)
					})}
				</fieldset>
			</PopoverContent>
		</Popover>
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
	Line: NEW_INSPECTION_DIALOG_ELEMENTS.Line,
}

// every element set
const ELEMENTS: InspectionTopicSectionElements = {
	repositoryActions: INSPECTION_REPOSITORY_ACTIONS_ELEMENTS,
	findingsList: INSPECTION_FINDINGS_LIST_ELEMENTS,
}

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
			elements={ELEMENTS}
		/>
	)
}

/**
 * An inspection Topic's findings in its row on the Topics page, with the latest podcast episode's pills on each finding
 * a chapter narrates, and the Fix Prompt in each popup that offers it.
 */
export function InspectionTopicFindings({ topic }: { topic: TopicFeed }) {
	// Keep an offscreen feed row from requesting a page of private findings until the reader approaches it.
	const { ref, isVisible } = useIsVisible<HTMLDivElement>("480px 0px")
	if (!isVisible) {
		return (
			<div ref={ref} className={FINDINGS_CARD_CLASS}>
				<CoffeeLoading className="min-h-24 text-base" />
			</div>
		)
	}
	return (
		<SharedInspectionTopicFindings
			topic={topic}
			renderChapterPill={renderChapterPill}
			renderFixPrompt={toRenderFixPrompt(topic.id)}
			renderFixPromptExport={toRenderFixPromptExport(topic)}
			elements={INSPECTION_TOPIC_FINDINGS_ELEMENTS}
		/>
	)
}
