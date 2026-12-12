import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { PodcastEpisodePlayButtonElements } from "@carlnotes/core/components/PodcastEpisodePlayButton"
import {
	TopicVideoPlayer as SharedTopicVideoPlayer,
	type TopicVideoControl,
	type TopicVideoPlayerElements,
	type TopicVideoPlayerProps,
	type TopicVideoSurfaceControls,
} from "@carlnotes/core/components/TopicVideoPlayer"
import { playTopicVideo } from "@carlnotes/core/stores/podcastEpisodePlayerStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { Image } from "expo-image"
import { isPictureInPictureSupported, VideoView } from "expo-video"
import { Captions, CaptionsOff, Maximize, PictureInPicture2, Play, Volume2, VolumeX } from "lucide-react-native"
import { useEffect, useRef, useState } from "react"
import { Pressable, View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { InspectionBadge } from "@/components/primitives/topic-image"
import { useApiImageProps } from "@/hooks/useApiImageProps"
import { INFO_CARD_CLASS } from "@/sectionClasses"
import { useTopicVideoPlayer } from "@/useTopicVideoPlayer"
import {
	MOBILE_PLAYBACK_CONTROL_BUTTON_CLASS,
	PlaybackSpeedButton,
	SkipPlaybackButtons,
} from "./PlaybackControlButtons"
import { PodcastEpisodeSeekBar } from "./PodcastEpisodeSeekBar"

// each control's icon
const CONTROL_ICONS: Record<TopicVideoControl, typeof Captions> = {
	captions: Captions,
	mute: Volume2,
	pictureInPicture: PictureInPicture2,
	fullscreen: Maximize,
}

// the play button over the film's frame. the whole frame takes the press, and the round button hides while the film
// plays
const playButtonElements: PodcastEpisodePlayButtonElements = {
	Button: ({ children, label, onPress }) => (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			onPress={onPress}
			className="absolute inset-0 items-center justify-center active:opacity-75"
		>
			{children}
		</Pressable>
	),
	Icon: ({ isPlaying }) =>
		isPlaying ? null : (
			<View className="size-14 items-center justify-center rounded-full bg-primary shadow-raised">
				<Icon as={Play} className="size-7 text-primary-foreground" fill="currentColor" />
			</View>
		),
	Tooltip: ({ children }) => children,
}

export const TOPIC_VIDEO_PLAYER_ELEMENTS: TopicVideoPlayerElements = {
	Group: ({ children, className }) => <View className={className}>{children}</View>,
	Card: ({ children }) => <View className={cn(INFO_CARD_CLASS, "gap-3")}>{children}</View>,
	Title: ({ children, className }) => (
		<Text accessibilityRole="header" className={className}>
			{children}
		</Text>
	),
	Text: ({ children, className }) => <Text className={className}>{children}</Text>,
	Surface: TopicVideoSurface,
	InspectionBadge,
	PlayButton: ({ label, isPlaying, onPress }) => (
		<playButtonElements.Button label={label} size="lg" onPress={onPress}>
			<playButtonElements.Icon isPlaying={isPlaying} size="lg" />
		</playButtonElements.Button>
	),
	Controls: ({ playbackRate, onSkip, onSpeedPress }) => (
		<>
			<SkipPlaybackButtons onSkip={onSkip} />
			<PlaybackSpeedButton playbackRate={playbackRate} onPress={onSpeedPress} />
		</>
	),
	SeekBar: PodcastEpisodeSeekBar,
	ControlButton: ({ control, label, isPressed, disabled, onPress }) => {
		// hidden captions show the struck-through icon, and a muted film the crossed speaker
		const isCaptionsHidden = control === "captions" && !isPressed
		const isMuted = control === "mute" && isPressed
		const pressedStateIcon = isCaptionsHidden ? CaptionsOff : isMuted ? VolumeX : null
		return (
			<Button
				variant="ghost"
				size="icon"
				className={MOBILE_PLAYBACK_CONTROL_BUTTON_CLASS}
				disabled={disabled}
				accessibilityLabel={label}
				accessibilityState={isPressed === undefined ? undefined : { selected: isPressed }}
				onPress={onPress}
			>
				<Icon as={pressedStateIcon ?? CONTROL_ICONS[control]} className="size-4.5 text-muted-foreground" />
			</Button>
		)
	},
	Feedback: ({ isLoading, errorMessage }) =>
		errorMessage ? (
			<Text accessibilityRole="alert" className="text-sm text-destructive">
				{errorMessage}
			</Text>
		) : isLoading ? (
			<Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
				Loading film…
			</Text>
		) : null,
}

/**
 * Adapts the shared film player to an Expo film view, its built-in captions track, fullscreen, and
 * picture-in-picture.
 */
export function TopicVideoPlayer(props: TopicVideoPlayerProps) {
	return <SharedTopicVideoPlayer {...props} elements={TOPIC_VIDEO_PLAYER_ELEMENTS} />
}

// the Expo film view: the poster until the film's first frame, the captions track, the film's sound, and native
// controls only in fullscreen
function TopicVideoSurface({
	podcastEpisode,
	posterUrl,
	isTopicVideoLoaded,
	isCaptionsShown,
	isMuted,
	onSurfaceControls,
}: {
	podcastEpisode: PodcastEpisode
	posterUrl: string | null
	isTopicVideoLoaded: boolean
	isCaptionsShown: boolean
	isMuted: boolean
	onSurfaceControls: (surfaceControls: TopicVideoSurfaceControls) => void
}) {
	const player = useTopicVideoPlayer()

	// Keep a poster press with this surface until the selected film draws its first native frame.
	const videoViewRef = useRef<VideoView>(null)
	const requestedPresentation = useRef<((view: VideoView) => Promise<void>) | null>(null)
	const [hasFirstFrame, setHasFirstFrame] = useState(false)
	useEffect(() => {
		const present = (enter: (view: VideoView) => Promise<void>) => {
			const view = videoViewRef.current
			if (view && hasFirstFrame) {
				void enter(view)
				return
			}
			// An attached view is already loading. An idle poster starts the episode just as its play button does.
			requestedPresentation.current = enter
			if (!view) {
				void playTopicVideo(podcastEpisode).then((played) => {
					if (!played && requestedPresentation.current === enter) {
						requestedPresentation.current = null
					}
				})
			}
		}
		onSurfaceControls({
			enterFullscreen: () => present((view) => view.enterFullscreen()),
			enterPictureInPicture: isPictureInPictureSupported()
				? () => present((view) => view.startPictureInPicture())
				: null,
		})
	}, [hasFirstFrame, onSurfaceControls, podcastEpisode])

	// turn the film's sound off or on
	useEffect(() => {
		if (player && isTopicVideoLoaded) {
			player.muted = isMuted
		}
	}, [player, isMuted, isTopicVideoLoaded])

	// show or hide the film's built-in captions now, and again once a newly loaded film lists its tracks
	useEffect(() => {
		if (!player || !isTopicVideoLoaded) {
			return
		}
		const applyCaptions = (): void => {
			player.subtitleTrack = isCaptionsShown ? (player.availableSubtitleTracks[0] ?? null) : null
		}
		applyCaptions()
		const subscription = player.addListener("availableSubtitleTracksChange", applyCaptions)
		return () => subscription.remove()
	}, [player, isCaptionsShown, isTopicVideoLoaded])

	// show the poster until this film draws its first frame, and again once it unloads
	useEffect(() => {
		if (!isTopicVideoLoaded) {
			requestedPresentation.current = null
			setHasFirstFrame(false)
		}
	}, [isTopicVideoLoaded])

	// native controls show only while the film fills the screen. an unchecked poster loads with the session and is
	// never stored
	const [isFullscreen, setIsFullscreen] = useState(false)
	const posterImageProps = useApiImageProps(posterUrl)
	return (
		<View className="aspect-video w-full overflow-hidden rounded-lg bg-hero">
			{player && isTopicVideoLoaded && (
				<VideoView
					ref={videoViewRef}
					player={player}
					nativeControls={isFullscreen}
					contentFit="contain"
					allowsPictureInPicture
					onFirstFrameRender={() => {
						// Complete only this view's most recent press, once.
						setHasFirstFrame(true)
						const enter = requestedPresentation.current
						requestedPresentation.current = null
						if (enter && videoViewRef.current) {
							void enter(videoViewRef.current)
						}
					}}
					onFullscreenEnter={() => setIsFullscreen(true)}
					onFullscreenExit={() => setIsFullscreen(false)}
					accessibilityLabel={podcastEpisode.title ? `Film of ${podcastEpisode.title}` : "Film"}
					style={{ width: "100%", height: "100%" }}
				/>
			)}
			{/* the poster over the view until the film's first frame. its url is an api path */}
			{posterImageProps && !(isTopicVideoLoaded && hasFirstFrame) && (
				<Image
					{...posterImageProps}
					contentFit="contain"
					accessible={false}
					style={{ position: "absolute", width: "100%", height: "100%" }}
				/>
			)}
		</View>
	)
}
