import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	TopicVideoInfoSection,
	type TopicVideoInfoSectionElements,
} from "@carlnotes/core/components/TopicVideoInfoSection"
import { toTopicPodcastName } from "@carlnotes/core/lib/podcastEpisodeCopy"
import type { ReactNode } from "react"
import { PodcastEpisodeRow } from "@/components/podcast/PodcastEpisodeRow"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { TopicInfoSection as InfoSection } from "./TopicInfoSection"

// the film section's elements: the info section, the row at the podcast row's padding, and the Video button
const TOPIC_VIDEO_INFO_SECTION_ELEMENTS: TopicVideoInfoSectionElements = {
	Section: InfoSection,
	Row: (props) => (
		<ul>
			<PodcastEpisodeRow {...props} className="py-1 pl-0 hover:before:bg-transparent" />
		</ul>
	),
	VideoButton: PodcastEpisodeVideoButton,
}

/**
 * A topic's latest podcast episode as two labeled rows: its film, with the poster's play button, if the film is ready,
 * then the podcast episode with its play button. Each row may hold its feed's Subscribe button. The topic's popover
 * and the topic widget show them.
 */
export function TopicLatestPodcastEpisodeSections({
	topic,
	sectionClassName,
	filmSubscribeButton,
	podcastSubscribeButton,
}: {
	topic: Pick<TopicResponse, "latestPodcastEpisode" | "inspectionKind">
	sectionClassName?: string
	filmSubscribeButton?: ReactNode
	podcastSubscribeButton?: ReactNode
}) {
	const podcastEpisode = topic.latestPodcastEpisode
	return (
		<>
			<TopicVideoInfoSection
				podcastEpisode={podcastEpisode}
				className={sectionClassName}
				filmSubscribeButton={filmSubscribeButton}
				elements={TOPIC_VIDEO_INFO_SECTION_ELEMENTS}
			/>
			{podcastEpisode?.pagePath && (
				<InfoSection label={toTopicPodcastName(topic)} className={sectionClassName}>
					<ul>
						<PodcastEpisodeRow
							podcastEpisode={podcastEpisode}
							podcastEpisodePath={podcastEpisode.pagePath}
							isLatestPodcastEpisode
							podcastSubscribeButton={podcastSubscribeButton}
							// less padding than the episodes card gives the row, inside the section's own, and no hover highlight
							className="py-1 pl-0 hover:before:bg-transparent"
						/>
					</ul>
				</InfoSection>
			)}
		</>
	)
}
