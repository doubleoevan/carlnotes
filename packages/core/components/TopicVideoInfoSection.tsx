// the film's section of a topic's info: the latest podcast episode's film as one row, with the film's poster under
// a play button that opens the Video dialog, the podcast episode's title, and its details
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { TOPIC_VIDEO_NAME } from "@carlnotes/contracts/podcastEpisodes"
import type { ComponentType, ReactNode } from "react"
import { toPodcastEpisodePosterUrl } from "../lib/podcastEpisodePlayback"
import type { PodcastEpisodeRowProps } from "./PodcastEpisodeRow"
import type { PodcastEpisodeVideoButtonProps } from "./PodcastEpisodeVideoButton"
import type { TopicInfoSectionProps } from "./TopicInfoSection"

// each app's labeled info section, podcast episode row, and Video button
export type TopicVideoInfoSectionElements = {
	Section: ComponentType<TopicInfoSectionProps>
	Row: ComponentType<PodcastEpisodeRowProps>
	VideoButton: ComponentType<PodcastEpisodeVideoButtonProps>
}

// the topic's latest podcast episode, whether the section leads the info, the section's class, the film's Subscribe
// button, and the app's elements
type TopicVideoInfoSectionProps = {
	podcastEpisode: PodcastEpisode | null
	isFirst?: boolean
	className?: string
	filmSubscribeButton?: ReactNode
	elements: TopicVideoInfoSectionElements
}

/**
 * Composes the film's section of a topic's info, only for a latest podcast episode with a ready film.
 */
export function TopicVideoInfoSection({
	podcastEpisode,
	isFirst,
	className,
	filmSubscribeButton,
	elements: { Section, Row, VideoButton },
}: TopicVideoInfoSectionProps) {
	if (!podcastEpisode?.video) {
		return null
	}
	return (
		<Section label={TOPIC_VIDEO_NAME} isFirst={isFirst} className={className}>
			{/* the poster's play button in the play button's place, then the row's own title and details */}
			<Row
				podcastEpisode={podcastEpisode}
				podcastEpisodePath={podcastEpisode.pagePath}
				isLatestPodcastEpisode
				filmSubscribeButton={filmSubscribeButton}
				playButton={
					<VideoButton
						podcastEpisode={podcastEpisode}
						label="Play film"
						surface="topic-info"
						size="thumbnail"
						posterUrl={toPodcastEpisodePosterUrl(podcastEpisode)}
					/>
				}
			/>
		</Section>
	)
}
