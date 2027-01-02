import { isInspectionTopic, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { View } from "react-native"
import { InspectionLog } from "@/components/inspection/InspectionLog"
import { NotesSection } from "@/components/note/NotesSection"
import { PodcastEpisodesCard } from "@/components/podcast/PodcastEpisodesCard"
import { INFO_CARD_CLASS } from "@/sectionClasses"
import { CollapsibleSection } from "./CollapsibleSection"
import { RelatedTopicsSection } from "./RelatedTopicsSection"
import { TopicInfoContent } from "./TopicInfo"
import { TopicScanHistory } from "./TopicScanHistory"
import { TopicSettingsCard } from "./TopicSettingsCard"

// the topic, and where its notes section reports the count of its notes
type TopicPageCardsProps = {
	topic: TopicResponse
	onNoteCountChange?: (noteCount: number | null) => void
	onTopicMemoryRemoved?: () => void
}

/**
 * Presents the web Topic page's cards in their phone-width order.
 */
export function TopicPageCards({ topic, onNoteCountChange, onTopicMemoryRemoved }: TopicPageCardsProps) {
	return (
		<View className="mx-4">
			{/* the prompt and recap precede the read-only configuration, and an inspection Topic's Clipboard holds both */}
			{!isInspectionTopic(topic) && (
				<CollapsibleSection title={toTopicKindDefinition(topic).infoTitle} hasClosedDivider>
					<View className={INFO_CARD_CLASS}>
						<TopicInfoContent topic={topic} isCard />
					</View>
				</CollapsibleSection>
			)}
			<TopicSettingsCard topic={topic} />
			{/* the topic's podcast episodes, history, notes, and related topics follow its configuration */}
			<PodcastEpisodesCard topic={topic} />
			{/* the scan history with its Journal, or an inspection Topic's Inspection log with its Binder in its place */}
			{isInspectionTopic(topic) ? (
				<InspectionLog topic={topic} onTopicMemoryRemoved={onTopicMemoryRemoved} />
			) : (
				<TopicScanHistory topic={topic} onTopicMemoryRemoved={onTopicMemoryRemoved} />
			)}
			<NotesSection topic={topic} onNoteCountChange={onNoteCountChange} />
			<RelatedTopicsSection relatedTopics={topic.relatedTopics} />
		</View>
	)
}
