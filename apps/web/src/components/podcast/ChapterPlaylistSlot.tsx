// Each slot owns one source and its cues. A preload has no play listener until it becomes active.
import { toApiUrl } from "@carlnotes/client/apiClient"
import type { ChapterPlaylistSlotProps } from "@carlnotes/core/components/RecentUpdatesVideoPlayer"
import { useEffect, useRef, useState } from "react"
import { enterFilmElementFullscreen, toTopicVideoSupport } from "@/stores/topicVideoElement"

export function ChapterPlaylistSlot(props: ChapterPlaylistSlotProps) {
	const { item, fixtureMediaPath, active, playing, visible, rate, muted, captions, seek, onControls } = props
	const media = useRef<HTMLVideoElement>(null)
	const captionTrack = useRef<HTMLTrackElement>(null)
	const poster = useRef<HTMLImageElement>(null)
	const latest = useRef(props)
	latest.current = props
	const [readyId, setReadyId] = useState<string | null>(null)
	const [failedId, setFailedId] = useState<string | null>(null)
	const ready = readyId === item.id
	const failed = failedId === item.id
	const initialSeek = useRef(false)

	// The browser keeps its fullscreen or floating view attached to this video across source changes.
	useEffect(() => {
		const video = media.current
		if (!video) {
			return
		}
		const enter = () => latest.current.onPresentationChange(true)
		const leave = () => latest.current.onPresentationChange(false)
		const fullscreen = () => latest.current.onPresentationChange(document.fullscreenElement === video)
		video.addEventListener("enterpictureinpicture", enter)
		video.addEventListener("leavepictureinpicture", leave)
		video.addEventListener("webkitbeginfullscreen", enter)
		video.addEventListener("webkitendfullscreen", leave)
		video.addEventListener("fullscreenchange", fullscreen)
		return () => {
			video.removeEventListener("enterpictureinpicture", enter)
			video.removeEventListener("leavepictureinpicture", leave)
			video.removeEventListener("webkitbeginfullscreen", enter)
			video.removeEventListener("webkitendfullscreen", leave)
			video.removeEventListener("fullscreenchange", fullscreen)
			if (document.pictureInPictureElement === video) {
				void document.exitPictureInPicture().catch(() => {})
			}
		}
	}, [])

	// A track's native load event does not bubble to React's root. A cached track can already be loaded.
	useEffect(() => {
		const element = captionTrack.current
		if (!element || !item.captionsUrl) {
			return
		}
		const clipCaptions = () => {
			const track = element.track
			for (const cue of Array.from(track.cues ?? [])) {
				if (cue.endTime <= item.startSeconds || cue.startTime >= item.endSeconds) {
					track.removeCue(cue)
				} else {
					cue.startTime = Math.max(cue.startTime, item.startSeconds)
					cue.endTime = Math.min(cue.endTime, item.endSeconds)
				}
			}
		}
		element.addEventListener("load", clipCaptions)
		if (element.readyState === 2) {
			clipCaptions()
		}
		return () => element.removeEventListener("load", clipCaptions)
	}, [item.startSeconds, item.endSeconds, item.captionsUrl])

	// The same element survives a preload handoff. Never start audio while the element is hidden.
	useEffect(() => {
		const video = media.current
		if (!video) {
			return
		}
		video.muted = muted || !active
		video.playbackRate = rate
		const track = video.textTracks[0]
		if (track) {
			track.mode = active && captions ? "showing" : "hidden"
		}
		if (ready && active) {
			latest.current.onReady()
		}
		if (failed && active) {
			latest.current.onError()
		}
	}, [active, ready, failed, muted, rate, captions])
	useEffect(() => {
		const video = media.current
		if (!video) {
			return
		}
		if (active && playing) {
			let current = true
			void video.play().catch(() => {
				if (current && latest.current.item.id === item.id) {
					latest.current.onBlocked()
				}
			})
			return () => {
				current = false
				video.pause()
			}
		}
		video.pause()
	}, [active, playing, item.id])
	// Stop the source at the chapter boundary even between the browser's sparse timeupdate events.
	useEffect(() => {
		const video = media.current
		if (!video || !active || !playing || !ready || item.kind !== "chapter") {
			return
		}
		let timer: ReturnType<typeof setTimeout>
		const check = () => {
			clearTimeout(timer)
			if (video.paused || video.seeking || video.readyState < 2) {
				return
			}
			const remaining = item.endSeconds - video.currentTime
			if (remaining <= 0.01) {
				video.pause()
				latest.current.onEnded()
			} else {
				timer = setTimeout(check, Math.max(15, (remaining * 1000) / rate))
			}
		}
		video.addEventListener("playing", check)
		video.addEventListener("seeked", check)
		check()
		return () => {
			clearTimeout(timer)
			video.removeEventListener("playing", check)
			video.removeEventListener("seeked", check)
		}
	}, [item, active, playing, ready, rate])
	useEffect(() => {
		if (seek?.id === item.id && media.current && ready) {
			media.current.currentTime = seek.seconds
		}
	}, [item.id, seek, ready])
	useEffect(() => {
		const video = media.current
		if (!active || !video) {
			return
		}
		onControls({
			enterFullscreen:
				toTopicVideoSupport().hasFullscreen && item.kind === "chapter" ? () => enterFilmElementFullscreen(video) : null,
			enterPictureInPicture:
				document.pictureInPictureEnabled && item.kind === "chapter"
					? () => void video.requestPictureInPicture().catch(() => {})
					: null,
		})
	}, [active, onControls, item.kind])
	useEffect(() => {
		const image = poster.current
		const video = media.current
		if (!image || !video || !active || matchMedia("(prefers-reduced-motion: reduce)").matches) {
			return
		}
		const scale = item.kind === "intro" ? [1, 1.08] : [1.08, 1]
		const animation = image.animate(
			scale.map((value) => ({ transform: `scale(${value})` })),
			{ duration: item.endSeconds * 1000, fill: "forwards" },
		)
		// The host portrait follows the media clock through pauses, buffering, seeks and rate changes.
		const sync = () => {
			animation.currentTime = video.currentTime * 1000
			animation.playbackRate = video.playbackRate
			if (video.paused || video.seeking || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
				animation.pause()
			} else {
				animation.play()
			}
		}
		const events = ["playing", "pause", "waiting", "seeking", "seeked", "ratechange"]
		for (const event of events) {
			video.addEventListener(event, sync)
		}
		sync()
		return () => {
			for (const event of events) {
				video.removeEventListener(event, sync)
			}
			animation.cancel()
		}
	}, [active, item])
	return (
		<div
			aria-hidden={!visible}
			className="absolute inset-0"
			style={{ opacity: visible ? 1 : 0, pointerEvents: visible ? "auto" : "none" }}
		>
			<video
				ref={media}
				playsInline
				preload="auto"
				muted={!active || muted}
				className="h-full w-full object-contain"
				src={toApiUrl(fixtureMediaPath?.(item.url) ?? item.url) + (item.startSeconds ? `#t=${item.startSeconds}` : "")}
				onLoadedMetadata={(event) => {
					initialSeek.current = true
					if (Math.abs(event.currentTarget.currentTime - item.startSeconds) > 0.05) {
						event.currentTarget.currentTime = item.startSeconds
					}
				}}
				onLoadedData={(event) => {
					if (
						item.startSeconds === 0 ||
						(initialSeek.current &&
							!event.currentTarget.seeking &&
							event.currentTarget.currentTime >= item.startSeconds)
					) {
						setReadyId(item.id)
					}
				}}
				onSeeked={() => setReadyId(item.id)}
				onPlaying={(event) => {
					if (event.currentTarget.currentTime >= item.startSeconds) {
						setReadyId(item.id)
						latest.current.onStarted()
					}
				}}
				onTimeUpdate={(event) => {
					const video = event.currentTarget
					if (!video.paused && !video.seeking && video.currentTime >= item.startSeconds) {
						latest.current.onStarted()
						latest.current.onTime(video.currentTime)
					}
				}}
				onEnded={() => latest.current.onEnded()}
				onError={() => setFailedId(item.id)}
			>
				{item.captionsUrl && (
					<track
						key={item.id}
						kind="captions"
						label="English"
						srcLang="en"
						src={toApiUrl(fixtureMediaPath?.(item.captionsUrl) ?? item.captionsUrl)}
						ref={captionTrack}
					/>
				)}
			</video>
			{item.kind !== "chapter" && (
				<img
					ref={poster}
					src={toApiUrl(fixtureMediaPath?.("hosts.png") ?? "/api/recent-updates-video/hosts.png")}
					alt="Carl and Vienna"
					className="absolute inset-0 size-full object-contain"
				/>
			)}
		</div>
	)
}
