import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	type InspectionLogElements,
	InspectionLog as SharedInspectionLog,
} from "@carlnotes/core/components/InspectionLog"
import { toInspectionBinderCopy } from "@carlnotes/core/components/TopicMemoriesDialog"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DashedDividers } from "@/components/common/DashedDividers"
import { Pagination } from "@/components/common/Pagination"
import { ShimmerText } from "@/components/common/ShimmerText"
import { PodcastEpisodeNumberPill } from "@/components/podcast/PodcastEpisodePill"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { TopicMemoriesDialog } from "@/components/topic/TopicMemoriesDialog"

// each text tone's classes in a row: the time, the muted empty line where a row's text sits, the running line, which
// shimmers as a running scan's does in the Brew diary, and a failure
const TEXT_TONE_CLASSES = {
	time: "shrink-0 text-sm",
	muted: "px-2 py-2.5 text-sm text-muted-foreground",
	running: "text-sm",
	error: "text-sm text-destructive",
} as const

// the Brew diary's collapsible section, card, and dashed rows, the commit in code in the standard link color, the film
// and podcast episode pills, and the page numbers
const INSPECTION_LOG_ELEMENTS: InspectionLogElements = {
	Section: ({ title, titleAside, children }) => (
		<CollapsibleSection title={title} titleAside={titleAside} hasClosedDivider>
			{children}
		</CollapsibleSection>
	),
	// a dashed line between each two rows, because the shared log gives a row no place in the list
	Card: ({ children }) => (
		<View className="rounded-lg border border-separator bg-card p-1 shadow-raised">
			<DashedDividers>{children}</DashedDividers>
		</View>
	),
	Row: ({ children }) => (
		<View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-1 py-2.5 pr-1 pl-2">{children}</View>
	),
	// the running line shimmers, and every other tone is plain text
	Text: ({ text, tone }) =>
		tone === "running" ? (
			<ShimmerText className={TEXT_TONE_CLASSES[tone]}>{text}</ShimmerText>
		) : (
			<Text className={TEXT_TONE_CLASSES[tone]}>{text}</Text>
		),
	Link: ({ label, href }) => (
		<AnchorLink href={href} accessibilityLabel={`Commit ${label}`} hitSlop={toTouchTargetHitSlop(20)}>
			<Text className="font-mono text-sm text-link">{label}</Text>
		</AnchorLink>
	),
	// the film's pill before the podcast episode's, at the row's right
	PodcastEpisodePill: ({ podcastEpisode }) => (
		<View className="ml-auto flex-row items-center gap-1.5">
			<PodcastEpisodeNumberPill podcastEpisode={podcastEpisode} isVideoPillShown />
		</View>
	),
	Pagination,
}

/**
 * The app's Audit log on an inspection Topic's screen, in place of the Brew diary, with the Binder beside its title.
 */
export function InspectionLog({
	topic,
	onTopicMemoryRemoved,
}: {
	topic: TopicResponse
	onTopicMemoryRemoved?: () => void
}) {
	return (
		<SharedInspectionLog
			topic={topic}
			notebookButton={
				<TopicMemoriesDialog
					topicId={topic.id}
					entryCount={topic.inspectionLogCount ?? topic.inspectionLog?.length ?? 0}
					topicMemoryCount={topic.topicMemoryCount}
					canRateTopicMemories={topic.canRateTopicMemories}
					copy={toInspectionBinderCopy(topic.inspectionRepository?.inspectionStatus === "running")}
					onTopicMemoryRemoved={onTopicMemoryRemoved}
				/>
			}
			elements={INSPECTION_LOG_ELEMENTS}
		/>
	)
}
