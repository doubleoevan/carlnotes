import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { FindingSearchRow } from "@carlnotes/contracts/search"
import type { ComponentType, ReactNode } from "react"
import type { TopicFeedHandlers } from "../hooks/useTopicFindingActions"
import { toTimeAgoLabel } from "../lib/chatMessages"
import type { TopicImageProps } from "./TopicImage"

export type TopicFindingResultRowProps = Pick<FindingSearchRow, "finding" | "topic"> & {
	rank: number
	occurredAt: string
	latestPodcastEpisode?: PodcastEpisode | null
	topicFeedHandlers: TopicFeedHandlers
	isLast?: boolean
	isPending?: boolean
}

export type TopicFindingResultRowElements = {
	TopicResource: ComponentType<
		Omit<TopicFindingResultRowProps, "occurredAt" | "finding"> & {
			resource: FindingSearchRow["finding"]
			isBookmarkOnLine: boolean
			metadata: ReactNode
		}
	>
	TopicImage: ComponentType<TopicImageProps>
	DotSeparatedTexts: ComponentType<{ texts: string[] }>
}

/** Search and Topic updates open the same Finding and show its Topic and age before the chapter actions. */
export function TopicFindingResultRow({
	finding,
	topic,
	occurredAt,
	elements: { TopicResource, TopicImage, DotSeparatedTexts },
	...props
}: TopicFindingResultRowProps & { elements: TopicFindingResultRowElements }) {
	return (
		<TopicResource
			{...props}
			resource={finding}
			topic={topic}
			isBookmarkOnLine
			metadata={
				<>
					<TopicImage size="thumbnail" name={topic.name} image={topic.image ?? null} />
					<DotSeparatedTexts texts={[topic.name, toTimeAgoLabel(Date.parse(occurredAt), Date.now())]} />
				</>
			}
		/>
	)
}
