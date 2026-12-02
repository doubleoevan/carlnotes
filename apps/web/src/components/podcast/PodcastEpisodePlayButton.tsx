import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import {
	type PodcastEpisodePlayButtonElements,
	PodcastEpisodePlayButton as SharedPodcastEpisodePlayButton,
} from "@carlnotes/core/components/PodcastEpisodePlayButton"
import { cn } from "@carlnotes/nightshift/classNames"
import { Pause, Play } from "lucide-react"
import { canPrepareMediaFromSummary, preconnectMedia } from "@/lib/preconnectMedia"
import { PLAY_BUTTON_CLASS } from "@/lib/styleClasses"
import { PodcastEpisodeTooltip } from "./PodcastEpisodeDetails"

export const PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS: PodcastEpisodePlayButtonElements = {
	Button: ({ children, label, isLoading, onPress, onHover, className, size }) => (
		<button
			type="button"
			aria-label={label}
			onClick={(event) => {
				event.stopPropagation()
				onPress()
			}}
			aria-busy={isLoading || undefined}
			onFocus={() => {
				preconnectMedia()
				onHover?.()
			}}
			onTouchStart={() => {
				preconnectMedia()
				onHover?.()
			}}
			onMouseEnter={() => {
				preconnectMedia()
				onHover?.()
			}}
			className={cn("shrink-0 hover:opacity-75", isLoading && "animate-pulse", className)}
		>
			<span
				className={cn(
					PLAY_BUTTON_CLASS,
					size === "lg" ? "size-14 sm:size-16" : size === "default" ? "size-11" : "size-6",
				)}
			>
				{children}
			</span>
		</button>
	),
	Icon: ({ isPlaying, size }) => {
		const PlaybackIcon = isPlaying ? Pause : Play
		return (
			<PlaybackIcon
				className={cn("fill-current", size === "lg" ? "size-7" : size === "default" ? "size-4" : "size-3")}
			/>
		)
	},
	Tooltip: PodcastEpisodeTooltip,
}

/**
 * Adapts the shared episode play button to browser controls and its detail tooltip.
 */
export function PodcastEpisodePlayButton({
	podcastEpisode,
	className,
	label,
	isPlaying,
	onMouseEnter,
	onPress,
	size = "sm",
}: {
	podcastEpisode: PodcastEpisodeSummary
	className?: string
	label?: string
	isPlaying?: boolean
	size?: "sm" | "default" | "lg"
	onPress?: () => void
	onMouseEnter?: () => void
}) {
	return (
		<SharedPodcastEpisodePlayButton
			podcastEpisode={podcastEpisode}
			canPrepareMedia={canPrepareMediaFromSummary}
			className={className}
			label={label}
			isPlaying={isPlaying}
			size={size}
			onHover={onMouseEnter}
			onPress={onPress}
			elements={PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS}
		/>
	)
}
