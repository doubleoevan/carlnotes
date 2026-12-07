import type { PodcastEpisode, PodcastEpisodeChapter, PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import {
	type FindingChapterPillProps,
	type PodcastEpisodePillElements,
	PodcastEpisodeChapterPill as SharedChapterPill,
	FindingChapterPill as SharedFindingChapterPill,
	PodcastEpisodeNumberPill as SharedNumberPill,
	PodcastEpisodePlaybackPill as SharedPlaybackPill,
} from "@carlnotes/core/components/PodcastEpisodePill"

export { useIsFindingChapterPlaying } from "@carlnotes/core/components/PodcastEpisodePill"

import { Mic } from "lucide-react"
import { PodcastEpisodeTooltip } from "./PodcastEpisodeDetails"
import { PodcastEpisodeVideoButton } from "./PodcastEpisodeVideoButton"

const elements: PodcastEpisodePillElements = {
	VideoButton: PodcastEpisodeVideoButton,
	Button: ({ children, label, onPress, className }) => (
		<button
			type="button"
			aria-label={label}
			className={className}
			onClick={(event) => {
				event.stopPropagation()
				onPress()
			}}
		>
			{children}
		</button>
	),
	Body: ({ text }) => (
		<>
			<Mic className="size-3" strokeWidth={2.5} />
			{text}
		</>
	),
	Tooltip: PodcastEpisodeTooltip,
}

/**
 * Adapts the shared chapter pill to the app's standard controls.
 */
export function PodcastEpisodeChapterPill(props: {
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	className?: string
}) {
	return <SharedChapterPill {...props} elements={elements} />
}

/**
 * Selects a Finding's narrated chapter and renders its shared pill.
 */
export function FindingChapterPill(props: FindingChapterPillProps) {
	return <SharedFindingChapterPill {...props} elements={elements} />
}

/**
 * Adapts the shared episode-number playback pill, after the film's Video pill if isVideoPillShown.
 */
export function PodcastEpisodeNumberPill({
	podcastEpisode,
	className,
	isVideoPillShown,
}: {
	podcastEpisode: PodcastEpisodeSummary | null
	className?: string
	isVideoPillShown?: boolean
}) {
	return podcastEpisode ? (
		<SharedNumberPill
			podcastEpisode={podcastEpisode}
			className={className}
			isVideoPillShown={isVideoPillShown}
			elements={elements}
		/>
	) : null
}

/**
 * Adapts the shared playing or paused toggle.
 */
export function PodcastEpisodePlaybackPill() {
	return <SharedPlaybackPill elements={elements} />
}
