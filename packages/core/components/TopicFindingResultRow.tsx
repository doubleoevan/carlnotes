import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { FindingSearchRow } from "@carlnotes/contracts/search"
import type { ComponentType, ReactNode } from "react"
import type { TopicFeedHandlers } from "../hooks/useTopicFindingActions"
import { toTimeAgoLabel } from "../lib/chatMessages"
import { visitAction } from "../lib/visitActions"
import type { TopicImageProps } from "./TopicImage"

export type TopicFindingResultRowProps = Pick<FindingSearchRow, "finding" | "topic"> & {
	rank: number
	isSearchResult?: boolean
	occurredAt: string
	podcastEpisode?: PodcastEpisode | null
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
	isSearchResult,
	topicFeedHandlers,
	elements: { TopicResource, TopicImage, DotSeparatedTexts },
	...resultRowProps
}: TopicFindingResultRowProps & { elements: TopicFindingResultRowElements }) {
	// The same component appears in News. Only a search result counts here.
	const resultFeedHandlers = isSearchResult
		? {
				...topicFeedHandlers,
				openTopicFinding: (topicFindingId: string) => {
					visitAction("visit_search_result_opened", { kind: "finding", rank: resultRowProps.rank })
					topicFeedHandlers.openTopicFinding(topicFindingId)
				},
			}
		: topicFeedHandlers
	return (
		<TopicResource
			topicFeedHandlers={resultFeedHandlers}
			{...resultRowProps}
			resource={finding}
			topic={topic}
			isBookmarkOnLine
			metadata={
				<>
					<TopicImage
						packageSkill={topic.packageSkill}
						size="thumbnail"
						name={topic.name}
						image={topic.image ?? null}
					/>
					<DotSeparatedTexts texts={[topic.name, toTimeAgoLabel(Date.parse(occurredAt), Date.now())]} />
				</>
			}
		/>
	)
}
