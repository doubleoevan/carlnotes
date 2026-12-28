import { toApiUrl } from "@carlnotes/client/apiClient"
import { readFixPrompt } from "@carlnotes/client/fixPromptClient"
// the app's repository line and findings list on an inspection Topic's screen, as the web draws them at phone width:
// the line as the header's description, and the list in the screen's collapsible section, in a card like the Topic
// findings' with the page numbers under it, with the status menu at the card's top left, whose sheet's rows check
// like search's filters, and each finding's row opening its popup with its Fix Prompt. the same list shows in an
// inspection Topic's row on the Topics screen, in the card alone
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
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
import { Image } from "expo-image"
import { X } from "lucide-react-native"
import { useState } from "react"
import { Pressable, View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { COPY_FORMATS_DIALOG_ELEMENTS } from "@/components/common/copyFormatsDialogElements"
import { Pagination } from "@/components/common/Pagination"
import { CardTopRow } from "@/components/dashboard/dashboardElements"
import { PodcastEpisodeChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Badge } from "@/components/primitives/badge"
import { Button, toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { FixPromptPanel } from "./FixPromptDialog"
import { InspectionFilter } from "./InspectionFilter"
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
	Section: ({ title, titleAside, children, after }) => (
		<CollapsibleSection title={title} titleAside={titleAside} isContentKept hasClosedDivider>
			<View className={FINDINGS_CARD_CLASS}>{children}</View>
			{after}
		</CollapsibleSection>
	),
	// Match the narrow web layout with Report at the right and counts below the controls.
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
	MultiSelect: InspectionFilter,
	Text: ({ text, tone }) => <Text className={cn(TEXT_TONE_CLASSES[tone], "px-3 py-2")}>{text}</Text>,
	Pagination,
	Loading: () => <CoffeeLoading className="min-h-24" />,
	Row: InspectionFindingRow,
	info: INSPECTION_FINDING_INFO_ELEMENTS,
}

/**
 * The findings list elements in an inspection Topic's row on the Topics screen: the card alone, inset like a Topic's
 * findings card, with no collapsible section around it. The issue page numbers sit inside the card, so the section's
 * page numbers under its last row never stack with them.
 */
export const INSPECTION_TOPIC_FINDINGS_ELEMENTS: InspectionFindingsListElements = {
	...INSPECTION_FINDINGS_LIST_ELEMENTS,
	Section: ({ children, after }) => (
		<View className={cn(FINDINGS_CARD_CLASS, "mx-4")}>
			{children}
			{after ? <View className="pb-2">{after}</View> : null}
		</View>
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
 * The app's elements for the lines above the findings: a row of small buttons, and the new inspection sheet's lines.
 */
export const INSPECTION_REPOSITORY_ACTIONS_ELEMENTS: InspectionRepositoryActionsElements = {
	Inline: ({ children }) => <View className="flex-row flex-wrap items-center gap-2 pb-2">{children}</View>,
	Button: ({ label, onPress, isDisabled, variant }) => (
		<Button size="sm" variant={variant} accessibilityLabel={label} disabled={isDisabled} onPress={onPress}>
			<Text>{label}</Text>
		</Button>
	),
	connectGithub: NEW_INSPECTION_DIALOG_ELEMENTS.connectGithub,
	Line: NEW_INSPECTION_DIALOG_ELEMENTS.Line,
}

// the inspection dialog controls and selectable badge snippet
export const INSPECTION_README_BADGE_ELEMENTS: InspectionReadmeBadgeElements = {
	...COPY_FORMATS_DIALOG_ELEMENTS,
	Trigger: function InspectionReadmeBadgeTrigger({ imageUrl, label, onPress }) {
		// resolve the native image URL and match the target width to the loaded SVG
		const uri = imageUrl.startsWith("/") ? toApiUrl(imageUrl) : imageUrl
		const [badgeWidth, setBadgeWidth] = useState(160)
		return (
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={label}
				hitSlop={toTouchTargetHitSlop(44)}
				onPress={onPress}
				className="h-11 justify-center active:opacity-80"
			>
				<View className={INSPECTION_README_BADGE_FRAME_CLASS}>
					<Image
						source={{ uri }}
						style={{ width: badgeWidth, height: 20 }}
						onLoad={({ source }) => {
							if (source.width > 0 && source.height > 0) {
								setBadgeWidth(Math.ceil((20 * source.width) / source.height))
							}
						}}
						contentFit="contain"
						contentPosition="right"
						cachePolicy="none"
					/>
				</View>
			</Pressable>
		)
	},
}

const INSPECTION_TOPIC_ELEMENTS = {
	readmeBadge: INSPECTION_README_BADGE_ELEMENTS,
	repositoryActions: INSPECTION_REPOSITORY_ACTIONS_ELEMENTS,
	findingsList: INSPECTION_FINDINGS_LIST_ELEMENTS,
} satisfies InspectionTopicSectionElements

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
			elements={INSPECTION_TOPIC_ELEMENTS}
		/>
	)
}

/** Show the shared Report button and issue list in a Topics feed row. */
export function InspectionTopicFindings({ topic }: { topic: InspectionFeedTopic }) {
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
