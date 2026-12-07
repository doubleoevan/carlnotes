import type { InspectionKind } from "@carlnotes/contracts/enums"
import { isPublishedPodcastEpisode, type PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ComponentType } from "react"
import { toTopicKindLabel } from "../lib/inspectionTopicPage"
import { DotSeparatedTexts, type DotSeparatedTextsElements } from "./DotSeparatedTexts"

export type TopicSearchResultDetailsProps = {
	// an inspection Topic's kind, which labels the row Inspection in place of Topic
	inspectionKind?: InspectionKind | null
	viewerCount?: number | null
	subscriberCount?: number | null
	latestPodcastEpisode?: PodcastEpisodeSummary | null
}
export type TopicSearchResultDetailsElements = {
	Text: DotSeparatedTextsElements["Text"]
	PodcastPill: ComponentType<{ podcastEpisode: PodcastEpisodeSummary }>
}

/**
 * Shares a Topic search result's label, viewer and follower counts, and published podcast pill.
 */
export function TopicSearchResultDetails({
	inspectionKind,
	viewerCount,
	subscriberCount,
	latestPodcastEpisode,
	elements: { Text, PodcastPill },
}: TopicSearchResultDetailsProps & { elements: TopicSearchResultDetailsElements }) {
	return (
		<>
			{/* the label, Inspection for an inspection Topic, then only supplied counts, including zero */}
			<DotSeparatedTexts
				texts={[
					toTopicKindLabel(inspectionKind),
					viewerCount == null ? null : toCountLabel(viewerCount, "visitor"),
					subscriberCount == null ? null : toCountLabel(subscriberCount, "follower"),
				]}
				elements={{ Text }}
			/>
			{latestPodcastEpisode && isPublishedPodcastEpisode(latestPodcastEpisode) && (
				<PodcastPill podcastEpisode={latestPodcastEpisode} />
			)}
		</>
	)
}
