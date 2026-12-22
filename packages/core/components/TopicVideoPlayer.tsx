// the film player that the topic video section, the podcast episode page, and the Video dialog show: the film's frame
// with the play button over it, the seek bar split by chapter, the playback controls, and the captions, mute,
// picture-in-picture, and fullscreen controls. a page shows it in a card, and the Video dialog in its own frame

import { toInspectionBadgeLabel } from "@carlnotes/contracts/inspectionKinds"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toDotSeparatedText } from "@carlnotes/contracts/text"
import { type ComponentType, type ReactNode, useState } from "react"
import { useTopicVideoCaptions } from "../hooks/useTopicVideoCaptions"
import { toPodcastEpisodeDayDurationAndChapterLabels } from "../lib/labels"
import { toPodcastEpisodePosterUrl } from "../lib/podcastEpisodePlayback"
import {
	cycleTopicVideoPlaybackRate,
	playTopicVideo,
	skipTopicVideoBy,
	togglePlayback,
	usePlayerChapter,
	usePlayerPositionSeconds,
	usePodcastEpisodePlayer,
} from "../stores/podcastEpisodePlayerStore"
import { PodcastEpisodeChapterStatus } from "./PodcastEpisodeChapterStatus"
import type { PodcastEpisodeSeekBarProps } from "./PodcastEpisodeSeekBar"
import type { TopicImageElements } from "./TopicImage"
import { useCanShowTopicVideo } from "./TopicVideoDialogProvider"

// what the film's frame can do on its platform. a null control is hidden
export type TopicVideoSurfaceControls = {
	enterFullscreen: (() => void) | null
	enterPictureInPicture: (() => void) | null
}

// the film player's own controls beside play and the skips
export type TopicVideoControl = "captions" | "mute" | "pictureInPicture" | "fullscreen"

// the player layout uses each app's film element and its existing controls
export type TopicVideoPlayerElements = {
	InspectionBadge?: TopicImageElements["InspectionBadge"]
	Group: ComponentType<{ children: ReactNode; className?: string }>
	// the page's card around the film player, a column with the player's own gap
	Card: ComponentType<{ children: ReactNode }>
	Title: ComponentType<{ children: string; className: string }>
	// the card's small details line
	Text: ComponentType<{ children: ReactNode; className: string }>
	// the film's frame. it shows the poster until this podcast episode's film draws, and reports the controls its
	// platform supports
	Surface: ComponentType<{
		podcastEpisode: PodcastEpisode
		posterUrl: string | null
		isTopicVideoLoaded: boolean
		isCaptionsShown: boolean
		isMuted: boolean
		onSurfaceControls: (surfaceControls: TopicVideoSurfaceControls) => void
	}>
	// the play button over the frame. it fills the frame, and its round button hides while the film plays
	PlayButton: ComponentType<{ label: string; isPlaying: boolean; onPress: () => void }>
	// the skips and the speed, which show before the film is loaded
	Controls: ComponentType<{ playbackRate: number; onSkip: (skipSeconds: number) => void; onSpeedPress: () => void }>
	SeekBar: ComponentType<PodcastEpisodeSeekBarProps>
	ControlButton: ComponentType<{
		control: TopicVideoControl
		disabled?: boolean
		label: string
		isPressed?: boolean
		onPress: () => void
	}>
	Feedback: ComponentType<{ isLoading: boolean; errorMessage: string | null }>
}

// whether captions show and whether the film's sound is off. each choice lasts for the session, across every film
let isMutedForSession = false

// the platform controls before the frame reports its own
const NO_SURFACE_CONTROLS: TopicVideoSurfaceControls = {
	enterFullscreen: null,
	enterPictureInPicture: null,
}

// the podcast episode with a film, whether a card holds the player, and what the card shows under the controls
export type TopicVideoPlayerProps = {
	podcastEpisode: PodcastEpisode
	isCard?: boolean
	isPageFocused?: boolean
	cardFooter?: ReactNode
}

/**
 * Composes the film player for a podcast episode with a film, on its poster until a press plays it.
 */
export function TopicVideoPlayer({
	podcastEpisode,
	isCard = false,
	isPageFocused = true,
	cardFooter,
	elements,
}: TopicVideoPlayerProps & { elements: TopicVideoPlayerElements }) {
	const { Group, Card, Title, Text, Surface, SeekBar, Feedback, InspectionBadge } = elements
	// whether this podcast episode is loaded, whether it is loaded as the film, and the controls the frame supports
	const player = usePodcastEpisodePlayer()
	const canShow = useCanShowTopicVideo() && isPageFocused
	const isLoaded = canShow && player.podcastEpisode?.id === podcastEpisode.id
	const isTopicVideoLoaded = isLoaded && player.format === "video"
	const isPlaying = isTopicVideoLoaded && player.isPlaying
	const inspectionLabel = toInspectionBadgeLabel(podcastEpisode.inspectionKind)
	const episodeLabel = toTopicVideoEpisodeLabel(podcastEpisode)
	const [surfaceControls, setSurfaceControls] = useState(NO_SURFACE_CONTROLS)
	const { shown: isCaptionsShown, toggle: toggleCaptions } = useTopicVideoCaptions()
	const [isMuted, setIsMuted] = useState(isMutedForSession)

	// turn the film's sound off or on for this film and every film after it in the session
	const toggleMuted = (): void => {
		isMutedForSession = !isMuted
		setIsMuted(isMutedForSession)
	}

	// the film's frame, the seek bar, the control row, and what the page shows under them
	const topicVideoPlayer = (
		<TopicVideoPlayback
			elements={elements}
			surface={
				<>
					<Surface
						podcastEpisode={podcastEpisode}
						posterUrl={toPodcastEpisodePosterUrl(podcastEpisode)}
						isTopicVideoLoaded={isTopicVideoLoaded}
						isCaptionsShown={isCaptionsShown}
						isMuted={isMuted}
						onSurfaceControls={setSurfaceControls}
					/>
					{/* Keep the inspection type at the top right, even when the chapter wraps below it. */}
					<Group className="pointer-events-none absolute inset-x-2 top-2 flex flex-row-reverse flex-wrap items-start gap-1">
						{inspectionLabel && InspectionBadge && <InspectionBadge label={inspectionLabel} isTopicVideo />}
						{isTopicVideoLoaded && <TopicVideoChapterStatusBadge podcastEpisode={podcastEpisode} Text={Text} />}
					</Group>
				</>
			}
			isPlaying={isPlaying}
			label={
				canShow && player.preparingEpisodeId === podcastEpisode.id
					? "Loading podcast episode"
					: `${isPlaying ? "Pause" : "Play"} ${episodeLabel}`
			}
			onTogglePlayback={() => {
				if (isTopicVideoLoaded) {
					togglePlayback()
				} else {
					void playTopicVideo(podcastEpisode)
				}
			}}
			feedback={isTopicVideoLoaded && <Feedback isLoading={player.isLoading} errorMessage={player.errorMessage} />}
			seekBar={
				isLoaded ? (
					<LoadedFilmSeekBar podcastEpisode={podcastEpisode} SeekBar={SeekBar} />
				) : (
					<SeekBar
						podcastEpisode={podcastEpisode}
						positionSeconds={podcastEpisode.progressSeconds}
						isPodcastEpisodeLoaded={false}
						format="video"
					/>
				)
			}
			playbackRate={player.playbackRate}
			onSkip={(seconds) => skipTopicVideoBy(podcastEpisode, seconds)}
			onSpeedPress={() => cycleTopicVideoPlaybackRate(podcastEpisode)}
			captions={isCaptionsShown}
			onToggleCaptions={toggleCaptions}
			muted={isMuted}
			onToggleMuted={toggleMuted}
			surfaceControls={surfaceControls}
		/>
	)

	// a page's card, or the column inside the Video dialog's own frame
	if (isCard) {
		return (
			<Card>
				{/* the film title stays above the picture during playback, with the film's details in the top right */}
				<Group className="flex flex-row items-baseline justify-between gap-3">
					{podcastEpisode.title && (
						<Title className="min-w-0 flex-1 font-sans text-lg leading-snug font-bold">{podcastEpisode.title}</Title>
					)}
					<Text className="ml-auto shrink-0 text-xs text-muted-foreground sm:text-[0.8125rem]">
						{toDotSeparatedText(toPodcastEpisodeDayDurationAndChapterLabels(podcastEpisode))}
					</Text>
				</Group>
				{topicVideoPlayer}
				{cardFooter}
			</Card>
		)
	}
	return <Group className="flex flex-col gap-3">{topicVideoPlayer}</Group>
}

function toTopicVideoEpisodeLabel({ episodeNumber, title }: PodcastEpisode) {
	return episodeNumber === null ? title?.trim() || "film" : `episode ${episodeNumber}`
}

// Subscribe only the loaded film's badge to the clock. The player keeps the nearest chapter selected during music.
function TopicVideoChapterStatusBadge({
	podcastEpisode,
	Text,
}: {
	podcastEpisode: PodcastEpisode
	Text: TopicVideoPlayerElements["Text"]
}) {
	// The first and last chapter timestamps bound the spoken part of the film.
	const positionSeconds = usePlayerPositionSeconds()
	const chapter = usePlayerChapter()
	const first = podcastEpisode.chapters[0]
	const last = podcastEpisode.chapters.at(-1)
	// Inspection recordings include the closing cue in the last chapter.
	const outroStart = podcastEpisode.musicBounds?.closingMusicStartSeconds ?? last?.endSeconds
	const className = "mr-auto rounded-full bg-card px-2.5 py-1 text-xs font-semibold text-foreground shadow-raised"
	if (first && positionSeconds < first.startSeconds) {
		return <Text className={className}>Intro</Text>
	}
	if (outroStart !== undefined && positionSeconds >= outroStart && outroStart < (podcastEpisode.durationSeconds ?? 0)) {
		return <Text className={className}>Outro</Text>
	}

	// Only a chapter linked to a finding has an issue status.
	if (!chapter?.inspectionFindingId || !chapter.inspectionFindingStatus) {
		return null
	}
	return (
		<Text className={className}>
			{`Chapter ${chapter.position + 1} · `}
			<PodcastEpisodeChapterStatus topicId={podcastEpisode.topicId} chapter={chapter} />
		</Text>
	)
}

// One film frame, seek bar and control row for both an episode and an ordered recent updates video.
type TopicVideoPlaybackProps = {
	elements: Pick<TopicVideoPlayerElements, "Group" | "PlayButton" | "Controls" | "ControlButton">
	surface: ReactNode
	feedback: ReactNode
	seekBar: ReactNode
	label: string
	isPlaying: boolean
	onTogglePlayback: () => void
	playbackRate: number
	onSkip: (seconds: number) => void
	onSpeedPress: () => void
	captions: boolean
	onToggleCaptions: () => void
	muted: boolean
	onToggleMuted: () => void
	surfaceControls: TopicVideoSurfaceControls
}

export function TopicVideoPlayback({
	elements: { Group, PlayButton, Controls, ControlButton },
	surface,
	feedback,
	seekBar,
	label,
	isPlaying,
	onTogglePlayback,
	playbackRate,
	onSkip,
	onSpeedPress,
	captions,
	onToggleCaptions,
	muted,
	onToggleMuted,
	surfaceControls,
}: TopicVideoPlaybackProps) {
	return (
		<>
			<Group className="relative">
				{surface}
				<PlayButton label={label} isPlaying={isPlaying} onPress={onTogglePlayback} />
			</Group>
			{feedback}
			{seekBar}
			<Group className="flex flex-row flex-wrap items-center justify-between gap-1.5">
				<Group className="flex flex-row items-center gap-1.5">
					<Controls playbackRate={playbackRate} onSkip={onSkip} onSpeedPress={onSpeedPress} />
				</Group>
				<Group className="flex flex-row items-center gap-1.5">
					<ControlButton
						control="captions"
						label={captions ? "Hide captions" : "Show captions"}
						isPressed={captions}
						onPress={onToggleCaptions}
					/>
					<ControlButton control="mute" label={muted ? "Unmute" : "Mute"} isPressed={muted} onPress={onToggleMuted} />
					{surfaceControls.enterPictureInPicture && (
						<ControlButton
							control="pictureInPicture"
							label="Picture in picture"
							onPress={surfaceControls.enterPictureInPicture}
						/>
					)}
					{surfaceControls.enterFullscreen && (
						<ControlButton control="fullscreen" label="Fullscreen" onPress={surfaceControls.enterFullscreen} />
					)}
				</Group>
			</Group>
		</>
	)
}

// isolate frequent position updates from the film's controls
function LoadedFilmSeekBar({
	podcastEpisode,
	SeekBar,
}: {
	podcastEpisode: PodcastEpisode
	SeekBar: TopicVideoPlayerElements["SeekBar"]
}) {
	const positionSeconds = usePlayerPositionSeconds()
	return <SeekBar podcastEpisode={podcastEpisode} positionSeconds={positionSeconds} isPodcastEpisodeLoaded />
}
