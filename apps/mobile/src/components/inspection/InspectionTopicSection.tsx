// the app's repository line and findings list on an inspection Topic's screen, as the web draws them at phone width:
// the line as the header's description, and the list in the screen's collapsible section, in a card like the Topic
// findings' with the page numbers under it, with the status menu at the card's top left, whose sheet's rows check
// like search's filters, and each finding's row opening its popup with its Fix Prompt. the same list shows in an
// inspection Topic's row on the Topics screen, in the card alone
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import type { TopicDetails, TopicResponse } from "@carlnotes/contracts/topics"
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
import { ChevronDown, SlidersHorizontal, X } from "lucide-react-native"
import { type ComponentRef, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { FilterChoice } from "@/components/common/FilterChoice"
import { Pagination } from "@/components/common/Pagination"
import { Sheet } from "@/components/common/Sheet"
import { CardTopRow } from "@/components/dashboard/dashboardElements"
import { PodcastEpisodeChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Badge } from "@/components/primitives/badge"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { SELECT_TRIGGER_CLASS } from "@/components/primitives/select"
import { Text } from "@/components/primitives/text"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { FixPromptExportButton } from "./FixPromptButton"
import { FixPromptPanel } from "./FixPromptDialog"
import { InspectionReportButton } from "./InspectionReportCard"
import { INSPECTION_FINDING_INFO_ELEMENTS, InspectionFindingRow } from "./inspectionFindingElements"
import { NEW_INSPECTION_DIALOG_ELEMENTS } from "./NewInspectionDialog"

// each text tone's classes in the list's card: a muted line and an error
const TEXT_TONE_CLASSES = {
	muted: "text-sm text-muted-foreground",
	error: "text-sm text-destructive",
} as const

// the findings list's card, like the Topic findings' card
const FINDINGS_CARD_CLASS = "rounded-lg border border-separator bg-card p-1 shadow-raised"

/**
 * The app's findings list elements: the Topic findings' card, with the status menu and the counts over the rows, and each
 * row opening its popup in a sheet. The section keeps its content mounted while closed, as the web's does.
 */
export const INSPECTION_FINDINGS_LIST_ELEMENTS: InspectionFindingsListElements = {
	Section: ({ title, children, after }) => (
		<CollapsibleSection title={title} isContentKept hasClosedDivider>
			<View className={FINDINGS_CARD_CLASS}>{children}</View>
			{after}
		</CollapsibleSection>
	),
	// the status menu at the left and the export or the report button at the right, inset like the rows, with the counts
	// under them, as the web shows them at phone width
	TopRow: ({ start, line, end }) => (
		<View className="gap-1 px-3 pt-2 pb-1">
			<CardTopRow line={start} select={end} />
			{line && <Text className={TEXT_TONE_CLASSES.muted}>{line}</Text>}
		</View>
	),
	// the subject's tag with its x, which shows every subject
	SubjectTag: ({ label, clearLabel, onClear }) => (
		<View className="px-3 pb-1">
			<Badge variant="secondary" className="items-center gap-1 pr-1">
				<Text>{label}</Text>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={clearLabel}
					hitSlop={toTouchTargetHitSlop(44)}
					onPress={onClear}
					className="active:opacity-75"
				>
					<Icon as={X} className="size-3" />
				</Pressable>
			</Badge>
		</View>
	),
	MultiSelect: FindingStatusMultiSelect,
	Text: ({ text, tone }) => <Text className={cn(TEXT_TONE_CLASSES[tone], "px-3 py-2")}>{text}</Text>,
	Pagination,
	Loading: () => <CoffeeLoading className="min-h-24" />,
	Row: InspectionFindingRow,
	info: INSPECTION_FINDING_INFO_ELEMENTS,
}

/**
 * The findings list elements in an inspection Topic's row on the Topics screen: the card alone, inset like a Topic's
 * findings card, with its page numbers under it and no collapsible section around it.
 */
const INSPECTION_TOPIC_FINDINGS_ELEMENTS: InspectionFindingsListElements = {
	...INSPECTION_FINDINGS_LIST_ELEMENTS,
	Section: ({ children, after }) => (
		<View>
			<View className={cn(FINDINGS_CARD_CLASS, "mx-4")}>{children}</View>
			{after}
		</View>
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

// the export of every open issue of the subject shown, which loads once its sheet opens
function toRenderFixPromptExport({ id, name }: Pick<TopicResponse, "id" | "name">): RenderFixPromptExport {
	return (exportScope) => <FixPromptExportButton topicId={id} topicName={name} {...exportScope} />
}

/**
 * The status menu: a small select's button with search's filter icon and its word, which reads out the checked choices,
 * and a sheet of rows that check like the search filters' sheet, which stays open as each row is checked or unchecked.
 */
function FindingStatusMultiSelect({ label, buttonLabel, valueLabel, values, choices, onToggle }: MultiSelectProps) {
	// whether the sheet is open, and the button that focus returns to as it closes
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<>
			<Pressable
				ref={triggerRef}
				accessibilityRole="button"
				accessibilityLabel={buttonLabel}
				accessibilityValue={{ text: valueLabel }}
				accessibilityState={{ expanded: isOpen }}
				onPress={() => setIsOpen(true)}
				className={cn(SELECT_TRIGGER_CLASS, "min-w-0 px-2")}
			>
				<Icon as={SlidersHorizontal} className="size-4 text-muted-foreground" />
				<Text numberOfLines={1} className="shrink text-sm">
					{buttonLabel}
				</Text>
				<Icon as={ChevronDown} className="size-4 text-muted-foreground" />
			</Pressable>
			{isOpen && (
				<Sheet title={label} triggerRef={triggerRef} onClose={() => setIsOpen(false)}>
					{choices.map((choice) => (
						<FilterChoice
							key={choice.value}
							label={choice.label}
							isSelected={values.includes(choice.value)}
							onSelect={() => onToggle(choice.value)}
						/>
					))}
				</Sheet>
			)}
		</>
	)
}

/**
 * The app's elements for the lines above the findings: a row of small buttons, and the new inspection sheet's lines.
 */
export const INSPECTION_REPOSITORY_ACTIONS_ELEMENTS: InspectionRepositoryActionsElements = {
	Inline: ({ children }) => <View className="flex-row flex-wrap items-center gap-2 pb-2">{children}</View>,
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button size="sm" variant={variant} accessibilityLabel={label} disabled={isDisabled} onPress={onPress}>
			<Text>{label}</Text>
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
 * An inspection Topic's pause and failure lines and its findings list on its screen, under its podcast in place of the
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
 * An inspection Topic's findings in its row on the Topics screen, with the latest podcast episode's pills on each
 * finding a chapter narrates, and the Fix Prompt in each popup that offers it.
 */
export function InspectionTopicFindings({ topic }: { topic: TopicDetails }) {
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
