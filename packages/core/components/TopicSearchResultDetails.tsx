import type { InspectionKind } from "@carlnotes/contracts/enums"
import { isPublishedPodcastEpisode, type PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicVideoDialogSurface } from "@carlnotes/contracts/visitAnalytics"
import type { ComponentType } from "react"
import { toTopicKindLabel } from "../lib/inspectionTopicPage"
import { toPodcastEpisodeVideoPill } from "../lib/topicVideoDisplay"
import { DotSeparatedTexts, type DotSeparatedTextsElements } from "./DotSeparatedTexts"
import type { PodcastEpisodeVideoButtonProps } from "./PodcastEpisodeVideoButton"

export type TopicSearchResultDetailsProps = {
	// an inspection Topic's kind, which labels the row Inspection in place of Topic
	inspectionKind?: InspectionKind | null
	packageSkill?: unknown
	viewerCount?: number | null
	subscriberCount?: number | null
	latestPodcastEpisode?: PodcastEpisodeSummary | null
	// where the film button before the podcast pill opens its Video dialog, for the dialog's visit event. A row without
	// one shows no film button
	videoSurface?: TopicVideoDialogSurface
}
export type TopicSearchResultDetailsElements = {
	Text: DotSeparatedTextsElements["Text"]
	PodcastPill: ComponentType<{ podcastEpisode: PodcastEpisodeSummary }>
	FilmButton: ComponentType<PodcastEpisodeVideoButtonProps>
}

/**
 * Shares a Topic search result's label, viewer and follower counts, and published podcast episode's film button and
 * pill.
 */
export function TopicSearchResultDetails({
	packageSkill,
	inspectionKind,
	viewerCount,
	subscriberCount,
	latestPodcastEpisode,
	videoSurface,
	elements: { Text, PodcastPill, FilmButton },
}: TopicSearchResultDetailsProps & { elements: TopicSearchResultDetailsElements }) {
	const publishedPodcastEpisode =
		latestPodcastEpisode && isPublishedPodcastEpisode(latestPodcastEpisode) ? latestPodcastEpisode : null
	const videoButton = videoSurface ? toPodcastEpisodeVideoPill(publishedPodcastEpisode, videoSurface) : null
	return (
		<>
			{/* the label, Inspection for an inspection Topic, then only supplied counts, including zero */}
			<DotSeparatedTexts
				texts={[
					toTopicKindLabel(inspectionKind, packageSkill),
					viewerCount == null ? null : toCountLabel(viewerCount, "visitor"),
					subscriberCount == null ? null : toCountLabel(subscriberCount, "follower"),
				]}
				elements={{ Text }}
			/>
			{/* the published podcast episode's film button, then its pill */}
			{videoButton && <FilmButton {...videoButton} />}
			{publishedPodcastEpisode && <PodcastPill podcastEpisode={publishedPodcastEpisode} />}
		</>
	)
}
