import {
	TopicFindingResultRow as SharedTopicFindingResultRow,
	type TopicFindingResultRowElements,
	type TopicFindingResultRowProps,
} from "@carlnotes/core/components/TopicFindingResultRow"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { TopicImage } from "@/components/primitives/topic-image"
import { TopicResource } from "@/components/topic/TopicResource"
import { useTopicFeedActions } from "@/providers/TopicFeedProvider"

const elements: TopicFindingResultRowElements = {
	TopicImage,
	DotSeparatedTexts,
	TopicResource: ({ topic, podcastEpisode, ...props }) => (
		<TopicResource
			{...props}
			topic={topic}
			latestPodcastEpisode={podcastEpisode}
			isRatable={topic.canRate}
			isBookmarkable={topic.canBookmark}
		/>
	),
}

/** Reuses the browser Finding popover and the signed-in reader’s feed actions. */
export function TopicFindingResultRow({
	topicFeedHandlers,
	...props
}: Omit<TopicFindingResultRowProps, "topicFeedHandlers"> &
	Partial<Pick<TopicFindingResultRowProps, "topicFeedHandlers">>) {
	const feedActions = useTopicFeedActions()
	const handlers = topicFeedHandlers ?? feedActions
	if (!handlers) {
		throw new Error("TopicFindingResultRow requires Finding actions")
	}
	return <SharedTopicFindingResultRow {...props} topicFeedHandlers={handlers} elements={elements} />
}
