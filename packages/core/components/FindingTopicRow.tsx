// the row of a Topic in a Finding's popup: the Topic that the Finding belongs to, or the Skill of the Finding's package
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TopicImageUrls } from "@carlnotes/contracts/topicImages"
import type { ComponentType, ReactNode } from "react"
import { toPodcastEpisodeVideoPill } from "../lib/topicVideoDisplay"
import type { PodcastEpisodeVideoButtonProps } from "./PodcastEpisodeVideoButton"
import type { TopicImageLinkProps } from "./TopicImageLink"

export type FindingTopicRowProps = {
	topic: { id: string; name: string }
	image: TopicImageUrls | null
	// the podcast episode of the play button. A press plays the whole podcast episode if onPlay is left out
	podcastEpisode: PodcastEpisodeSummary | null
	onPlay?: () => void
	// the podcast episode whose film the film button opens
	topicVideoPodcastEpisode?: PodcastEpisodeSummary | null
	byline?: ReactNode
	// closes the popup on a press of either link
	onOpen?: () => void
}

// each app's elements: a group, the image and the name that link to the Topic's page, and the two buttons
export type FindingTopicRowElements = {
	Group: ComponentType<{ className: string; children: ReactNode }>
	ImageLink: ComponentType<TopicImageLinkProps>
	NameLink: ComponentType<{ path: string; name: string; onOpen?: () => void }>
	PlayButton: ComponentType<{ podcastEpisode: PodcastEpisodeSummary; onPress?: () => void }>
	VideoButton: ComponentType<PodcastEpisodeVideoButtonProps>
}

/**
 * Shows a Topic's image beside its name, with the play button and the film button after the name and the byline below.
 * The row leaves out the button of a podcast episode or a film that the Topic doesn't have.
 */
export function FindingTopicRow({
	topic,
	image,
	podcastEpisode,
	onPlay,
	topicVideoPodcastEpisode,
	byline,
	onOpen,
	elements: { Group, ImageLink, NameLink, PlayButton, VideoButton },
}: FindingTopicRowProps & { elements: FindingTopicRowElements }) {
	const topicPath = toTopicPath(topic)
	const videoButtonProps = toPodcastEpisodeVideoPill(topicVideoPodcastEpisode, "finding-info")
	return (
		<Group className="flex flex-row items-center gap-3">
			<ImageLink image={image} size="list" name={topic.name} className="h-12 w-18" path={topicPath} onOpen={onOpen} />
			<Group className="min-w-0 flex-1">
				{/* the name, then the buttons, as on the Topic page */}
				<Group className="flex flex-row items-center gap-2">
					<NameLink path={topicPath} name={topic.name} onOpen={onOpen} />
					{podcastEpisode && <PlayButton podcastEpisode={podcastEpisode} onPress={onPlay} />}
					{videoButtonProps && <VideoButton {...videoButtonProps} />}
				</Group>
				{byline}
			</Group>
		</Group>
	)
}
