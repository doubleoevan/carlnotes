import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { ComponentType, ReactNode } from "react"
import { toPodcastEpisodeDayAndDurationLabels, toPodcastEpisodeTitleLabel } from "../lib/labels"
import { togglePodcastEpisodePlayback } from "../stores/podcastEpisodePlayActions"
import { useIsPodcastEpisodePlaying } from "../stores/podcastEpisodePlayerStore"

export type PodcastEpisodeRowProps = {
	podcastEpisode: PodcastEpisodeSummary
	podcastEpisodePath: string | null
	isLatestPodcastEpisode: boolean
	isPlayButtonMuted?: boolean
	className?: string
	onRemovePodcastEpisode?: () => void
	// the row's own play control, drawn in place of the play button
	playButton?: ReactNode
	// the Subscribe button of a film row or of a podcast row
	filmSubscribeButton?: ReactNode
	podcastSubscribeButton?: ReactNode
}
export type PodcastEpisodeRowElements = {
	Row: ComponentType<{ children: ReactNode; className?: string }>
	Group: ComponentType<{ children: ReactNode }>
	Play: ComponentType<{
		podcastEpisode: PodcastEpisodeSummary
		isPlaying: boolean
		isMuted: boolean
		onPress: () => void
		label: string
	}>
	Title: ComponentType<{ podcastEpisode: PodcastEpisodeSummary; path: string | null; children: ReactNode }>
	Metadata: ComponentType<{ children: ReactNode }>
	Remove: ComponentType<{ episodeNumber: number | null; onRemovePodcastEpisode: () => void }>
}

/**
 * Composes the episode row's distinct play, title, metadata, and permitted removal controls, with any control given
 * under the details or at the row's end.
 */
export function PodcastEpisodeRow({
	podcastEpisode,
	podcastEpisodePath,
	isLatestPodcastEpisode,
	isPlayButtonMuted = false,
	className,
	onRemovePodcastEpisode,
	playButton,
	filmSubscribeButton,
	podcastSubscribeButton,
	elements: { Row, Group, Play, Title, Metadata, Remove },
}: PodcastEpisodeRowProps & { elements: PodcastEpisodeRowElements }) {
	// combine playback state with the row metadata
	const isPlaying = useIsPodcastEpisodePlaying(podcastEpisode.id, "audio")
	const details = [
		...toPodcastEpisodeDayAndDurationLabels(podcastEpisode),
		...(isLatestPodcastEpisode ? ["latest"] : []),
	]
	return (
		<Row className={className}>
			{playButton ?? (
				<Play
					podcastEpisode={podcastEpisode}
					isPlaying={isPlaying}
					isMuted={isPlayButtonMuted}
					onPress={() => void togglePodcastEpisodePlayback(podcastEpisode.id)}
					label={`${isPlaying ? "Pause" : "Play"} episode ${podcastEpisode.episodeNumber}`}
				/>
			)}
			<Group>
				<Title podcastEpisode={podcastEpisode} path={podcastEpisodePath}>
					{toPodcastEpisodeTitleLabel(podcastEpisode)}
				</Title>
				<Metadata>{toTopicKindDefinition(podcastEpisode).titlePrefix + details.join(" · ")}</Metadata>
				{filmSubscribeButton}
			</Group>
			{podcastSubscribeButton}
			{onRemovePodcastEpisode && (
				<Remove episodeNumber={podcastEpisode.episodeNumber} onRemovePodcastEpisode={onRemovePodcastEpisode} />
			)}
		</Row>
	)
}
