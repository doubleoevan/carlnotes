import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import type { ComponentType, ReactNode } from "react"
import { togglePodcastEpisodePlayback } from "../stores/podcastEpisodePlayActions"
import { useIsPodcastEpisodePlaying, usePodcastEpisodePlayer } from "../stores/podcastEpisodePlayerStore"

export type PodcastEpisodePlayButtonElements = {
	Button: ComponentType<{
		children: ReactNode
		label: string
		isLoading?: boolean
		onPress: () => void
		onHover?: () => void
		className?: string
		size: "sm" | "default" | "lg"
	}>
	Icon: ComponentType<{ isPlaying: boolean; size: "sm" | "default" | "lg" }>
	Tooltip: ComponentType<{ podcastEpisode: PodcastEpisodeSummary; children: ReactNode }>
}

/**
 * Composes the episode play/pause action, label, icon, and optional platform tooltip.
 */
export function PodcastEpisodePlayButton({
	podcastEpisode,
	canPrepareMedia = false,
	elements: { Button, Icon, Tooltip },
	size = "sm",
	className,
	label,
	isPlaying: shownIsPlaying,
	onHover,
	onPress,
}: {
	podcastEpisode: PodcastEpisodeSummary
	canPrepareMedia?: boolean
	elements: PodcastEpisodePlayButtonElements
	size?: "sm" | "default" | "lg"
	className?: string
	// the button's accessible name, in place of the play or pause of the podcast episode by its number
	label?: string
	// whether the button shows pause, for a player of one format. the loaded podcast episode's playing state if left out
	isPlaying?: boolean
	onHover?: () => void
	onPress?: () => void
}) {
	const isPodcastEpisodePlaying = useIsPodcastEpisodePlaying(podcastEpisode.id, "audio")
	const { preparingEpisodeId } = usePodcastEpisodePlayer()
	const isLoading = preparingEpisodeId === podcastEpisode.id
	const isPlaying = shownIsPlaying ?? isPodcastEpisodePlaying

	// a numbered episode is named by its number, and a recording with none by its title
	const recordingName =
		podcastEpisode.episodeNumber === null ? podcastEpisode.title : `episode ${podcastEpisode.episodeNumber}`
	return (
		<Tooltip podcastEpisode={podcastEpisode}>
			<Button
				isLoading={isLoading}
				label={isLoading ? "Loading podcast episode" : (label ?? `${isPlaying ? "Pause" : "Play"} ${recordingName}`)}
				onPress={
					onPress ??
					(() =>
						void togglePodcastEpisodePlayback(podcastEpisode.id, canPrepareMedia ? podcastEpisode.audioUrl : undefined))
				}
				onHover={onHover}
				className={className}
				size={size}
			>
				<Icon isPlaying={isPlaying} size={size} />
			</Button>
		</Tooltip>
	)
}
