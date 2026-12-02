import {
	TopicFindingResultRow as SharedTopicFindingResultRow,
	type TopicFindingResultRowElements,
	type TopicFindingResultRowProps,
} from "@carlnotes/core/components/TopicFindingResultRow"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { TopicImage } from "@/components/primitives/topic-image"
import { TopicResource } from "@/components/topic/TopicResource"

const elements: TopicFindingResultRowElements = {
	TopicImage,
	DotSeparatedTexts,
	TopicResource: ({ rank, podcastEpisode, ...props }) => (
		<TopicResource {...props} topicFindingRank={rank} latestPodcastEpisode={podcastEpisode} />
	),
}

/** Reuses the native Finding sheet and its accessible title trigger. */
export function TopicFindingResultRow(props: TopicFindingResultRowProps) {
	return <SharedTopicFindingResultRow {...props} elements={elements} />
}
