import type { PodcastEpisode, PodcastEpisodeChapter, PodcastEpisodeFormat } from "@carlnotes/contracts/podcast"
import { type ComponentType, type ReactNode, useState } from "react"
import { toClockLabel } from "../lib/labels"
import { playPodcastEpisode, playTopicVideo, seekPlaybackTo } from "../stores/podcastEpisodePlayerStore"

export type PlaybackChapter = Pick<
	PodcastEpisodeChapter,
	"position" | "findingId" | "sourceUrl" | "title" | "faviconPath"
>

export type PlaybackSegment = {
	startSeconds: number
	endSeconds: number
	source: {
		podcastEpisodeId: string
		episodeNumber: number | null
		pagePath: string | null
		chapter: PlaybackChapter
		hasVideo: boolean
	} | null
}

export type PlaybackTimeline = {
	id: string
	segments: PlaybackSegment[]
	durationSeconds: number
	positionSeconds: number
	onSeek: (seconds: number) => void
}

export type PodcastEpisodeSeekBarProps =
	| { timeline: PlaybackTimeline }
	| {
			podcastEpisode: PodcastEpisode
			positionSeconds: number
			isPodcastEpisodeLoaded: boolean
			// the format a seek starts if the podcast episode is not loaded, audio if left out
			format?: PodcastEpisodeFormat
	  }
export type PodcastEpisodeSeekBarElements = {
	Group: ComponentType<{ children: ReactNode; className?: string }>
	Text: ComponentType<{ children: ReactNode; className?: string }>
	Track: ComponentType<{
		children: ReactNode
		positionSeconds: number
		durationSeconds: number
		onSeek: (seconds: number) => void
		onPreviewSeek: (seconds: number) => void
	}>
	Segment: ComponentType<{ weight: number; percent: number }>
}

/**
 * Composes weighted chapter segments and shared seek behavior with a platform range control.
 */
export function toPlaybackTimeline(props: PodcastEpisodeSeekBarProps): PlaybackTimeline {
	if ("timeline" in props) {
		return props.timeline
	}

	// A film and its audio keep the chapter sources and clock of their episode.
	const { podcastEpisode, positionSeconds, isPodcastEpisodeLoaded, format } = props
	const hasVideo = format === "video" || podcastEpisode.hasVideo === true || Boolean(podcastEpisode.video)
	return {
		id: podcastEpisode.id,
		segments: podcastEpisode.chapters.map((chapter) => ({
			startSeconds: chapter.startSeconds,
			endSeconds: chapter.endSeconds,
			source: {
				podcastEpisodeId: podcastEpisode.id,
				episodeNumber: podcastEpisode.episodeNumber,
				pagePath: podcastEpisode.pagePath,
				chapter,
				hasVideo,
			},
		})),
		positionSeconds,
		durationSeconds: podcastEpisode.durationSeconds ?? 0,
		onSeek: (seconds) => {
			if (isPodcastEpisodeLoaded) {
				seekPlaybackTo(seconds)
			} else if (format === "video") {
				void playTopicVideo(podcastEpisode, seconds)
			} else {
				void playPodcastEpisode(podcastEpisode, seconds)
			}
		},
	}
}

/** The same elapsed time, weighted chapter track and duration for an episode or a recent updates video. */
export function PodcastEpisodeSeekBar({
	elements: { Group, Text, Track, Segment },
	...props
}: PodcastEpisodeSeekBarProps & { elements: PodcastEpisodeSeekBarElements }) {
	const { segments, positionSeconds, durationSeconds, onSeek } = toPlaybackTimeline(props)
	const [previewPositionSeconds, setPreviewPositionSeconds] = useState<number | null>(null)
	const shownPositionSeconds = previewPositionSeconds ?? positionSeconds
	const handleSeek = (seconds: number): void => {
		setPreviewPositionSeconds(null)
		onSeek(seconds)
	}
	return (
		<Group className="flex flex-row items-center gap-3">
			<Text className="hidden text-xs tabular-nums text-muted-foreground sm:block">
				{toClockLabel(shownPositionSeconds)}
			</Text>
			<Track
				positionSeconds={Math.min(shownPositionSeconds, durationSeconds)}
				durationSeconds={durationSeconds}
				onSeek={handleSeek}
				onPreviewSeek={setPreviewPositionSeconds}
			>
				{/* chapter segments */}
				{segments.map((chapter) => {
					// size each segment by chapter duration and fill it through the current position
					const weight = Math.max(1, chapter.endSeconds - chapter.startSeconds)
					const percent = Math.min(100, Math.max(0, ((shownPositionSeconds - chapter.startSeconds) / weight) * 100))
					return <Segment key={chapter.startSeconds} weight={weight} percent={percent} />
				})}
			</Track>
			<Text className="hidden text-xs tabular-nums text-muted-foreground sm:block">
				{toClockLabel(durationSeconds)}
			</Text>
		</Group>
	)
}
