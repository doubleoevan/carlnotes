import { toApiUrl } from "@carlnotes/client/apiClient"
import { fetchRecentUpdatesVideoMediaUrl } from "@carlnotes/client/recentUpdatesVideoClient"
import type { ChapterPlaylistSlotProps } from "@carlnotes/core/components/RecentUpdatesVideoPlayer"
import { Image } from "expo-image"
import { isPictureInPictureSupported, useVideoPlayer, VideoView } from "expo-video"
import { useEffect, useRef, useState } from "react"
import { View } from "react-native"
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated"
import { replaceTopicVideoSource } from "@/topicVideoAdapter"

/** Keeps the current and next Expo source mounted on separate texture views during a handoff. */
export function ChapterPlaylistSlot(props: ChapterPlaylistSlotProps) {
	const { item, fixtureMediaPath, active, visible, playing, muted, rate, captions, seek, onControls } = props
	const latest = useRef(props)
	latest.current = props
	const view = useRef<VideoView>(null)
	// A fullscreen or picture-in-picture view keeps this player as its chapter changes.
	const pendingReplacement = useRef(Promise.resolve())
	const sourceId = useRef<string | null>(null)
	const [readyId, setReadyId] = useState<string | null>(null)
	const [failedId, setFailedId] = useState<string | null>(null)
	const [firstFrameId, setFirstFrameId] = useState<string | null>(null)
	const ready = readyId === item.id
	const failed = failedId === item.id
	const firstFrame = firstFrameId === item.id
	const player = useVideoPlayer(null, (instance) => {
		instance.muted = true
		instance.timeUpdateEventInterval = 0.1
	})
	const reducedMotion = useReducedMotion()
	const scale = useSharedValue(1)
	const stillStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
	useEffect(() => {
		const controller = new AbortController()
		// Clear the previous source's state, including when seeking back to a recently played chapter.
		setReadyId(null)
		setFailedId(null)
		setFirstFrameId(null)
		async function load() {
			// Skip a superseded chapter before fetching its source or handing it to Expo.
			controller.signal.throwIfAborted()
			const url = fixtureMediaPath
				? toApiUrl(fixtureMediaPath(item.url))
				: await fetchRecentUpdatesVideoMediaUrl(item.url, controller.signal)
			controller.signal.throwIfAborted()
			sourceId.current = item.id
			await replaceTopicVideoSource(player, { uri: url }, controller.signal)
			controller.signal.throwIfAborted()
			player.currentTime = item.startSeconds
			setReadyId(item.id)
		}
		// Expo cannot abort a replacement already in progress. Apply the latest source after that replacement settles.
		pendingReplacement.current = pendingReplacement.current.then(load).catch(() => {
			if (!controller.signal.aborted) {
				setFailedId(item.id)
			}
		})
		return () => {
			controller.abort()
			sourceId.current = null
		}
	}, [player, item, fixtureMediaPath])
	useEffect(() => {
		// Ignore late events from a chapter this view has already left.
		const isReady = () => readyId === latest.current.item.id && readyId === sourceId.current
		const time = player.addListener("timeUpdate", ({ currentTime }) => {
			if (isReady()) {
				latest.current.onTime(currentTime)
			}
		})
		const end = player.addListener("playToEnd", () => {
			if (isReady()) {
				latest.current.onEnded()
			}
		})
		const played = player.addListener("playingChange", ({ isPlaying }) => {
			if (isPlaying && isReady()) {
				latest.current.onStarted()
			}
		})
		const error = player.addListener("statusChange", ({ status }) => {
			if (status === "error" && sourceId.current === latest.current.item.id) {
				setFailedId(latest.current.item.id)
			}
		})
		return () => {
			time.remove()
			end.remove()
			played.remove()
			error.remove()
		}
	}, [player, readyId])
	useEffect(() => {
		player.muted = !active || muted
		player.playbackRate = rate
		if (active && failed) {
			latest.current.onError()
		}
		if (ready && active && (firstFrame || item.kind !== "chapter")) {
			latest.current.onReady()
		}
		if (ready && playing && active) {
			player.play()
		} else {
			player.pause()
		}
	}, [player, active, ready, firstFrame, failed, item.kind, playing, muted, rate])
	useEffect(() => {
		if (ready && seek?.id === item.id) {
			player.currentTime = seek.seconds
		}
	}, [player, seek, ready, item.id])
	useEffect(() => {
		const apply = () => {
			player.subtitleTrack = active && captions ? (player.availableSubtitleTracks[0] ?? null) : null
		}
		apply()
		const subscription = player.addListener("availableSubtitleTracksChange", apply)
		return () => subscription.remove()
	}, [player, active, captions])
	useEffect(() => {
		if (!active) {
			return
		}
		onControls({
			enterFullscreen: item.kind === "chapter" ? () => void view.current?.enterFullscreen() : null,
			enterPictureInPicture:
				isPictureInPictureSupported() && item.kind === "chapter"
					? () => void view.current?.startPictureInPicture()
					: null,
		})
	}, [active, onControls, item.kind])
	useEffect(() => {
		if (item.kind === "chapter" || !active || reducedMotion) {
			return
		}
		const start = item.kind === "intro" ? 1 : 1.08
		const end = item.kind === "intro" ? 1.08 : 1
		const time = player.currentTime
		scale.value = start + (end - start) * Math.min(1, time / item.endSeconds)
		if (playing) {
			scale.value = withTiming(end, { duration: (Math.max(0, item.endSeconds - time) * 1000) / rate })
		}
	}, [active, playing, player, rate, item, reducedMotion, scale])
	return (
		<View
			pointerEvents={visible ? "auto" : "none"}
			className="absolute inset-0"
			style={{ opacity: visible ? 1 : 0 }}
			accessibilityElementsHidden={!visible}
		>
			<VideoView
				ref={view}
				player={player}
				surfaceType="textureView"
				contentFit="contain"
				nativeControls={false}
				allowsPictureInPicture
				onFirstFrameRender={() => setFirstFrameId(sourceId.current)}
				onPictureInPictureStart={() => latest.current.onPresentationChange(true)}
				onPictureInPictureStop={() => latest.current.onPresentationChange(false)}
				onFullscreenEnter={() => latest.current.onPresentationChange(true)}
				onFullscreenExit={() => latest.current.onPresentationChange(false)}
				style={{ width: "100%", height: "100%" }}
			/>
			{item.kind !== "chapter" && (
				<Animated.View className="absolute inset-0" style={stillStyle}>
					<Image
						source={{ uri: toApiUrl(fixtureMediaPath?.("hosts.png") ?? "/api/recent-updates-video/hosts.png") }}
						contentFit="contain"
						style={{ width: "100%", height: "100%" }}
					/>
				</Animated.View>
			)}
		</View>
	)
}
