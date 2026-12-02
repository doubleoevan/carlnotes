import { fetchRecentUpdatesVideo, sendRecentUpdatesVideoPlayed } from "@carlnotes/client/recentUpdatesVideoClient"
import { sendTopicFindingConsumed } from "@carlnotes/client/topicFindingClient"
import type { RecentUpdatesVideoQuery, RecentUpdatesVideoResponse } from "@carlnotes/contracts/recentUpdatesVideo"
import { type ComponentType, useEffect, useMemo, useRef, useState } from "react"
import { useTopicVideoCaptions } from "../hooks/useTopicVideoCaptions"
import {
	type ChapterPlaylistItem,
	toChapterPlaylist,
	toChapterPlaylistSegments,
	toChapterSourceTime,
} from "../lib/chapterPlaylistPlayer"
import { toChapterIndexAt, toNextPlaybackRate } from "../lib/podcastEpisodePlayback"
import type { PodcastEpisodeBylineTopic } from "./PodcastEpisodeByline"
import { TopicVideoPlayback, type TopicVideoPlayerElements, type TopicVideoSurfaceControls } from "./TopicVideoPlayer"

export type RecentUpdatesVideoRequest = {
	query: RecentUpdatesVideoQuery
	userId: string | null
	controller: AbortController
	read: ReturnType<typeof fetchRecentUpdatesVideo>
	// Nightshift resolves its bundled media without a signed storage request.
	fixtureMediaPath?: (path: string) => string
}
export type ChapterPlaylistSlotProps = {
	item: ChapterPlaylistItem
	fixtureMediaPath?: (path: string) => string
	active: boolean
	visible: boolean
	playing: boolean
	muted: boolean
	captions: boolean
	rate: number
	seek: { id: string; seconds: number } | null
	onReady: () => void
	onTime: (seconds: number) => void
	onStarted: () => void
	onEnded: () => void
	onBlocked: () => void
	onError: () => void
	onControls: (controls: TopicVideoSurfaceControls) => void
	onPresentationChange: (presented: boolean) => void
}
export type RecentUpdatesVideoPlayerElements = Pick<
	TopicVideoPlayerElements,
	"Group" | "Text" | "Controls" | "ControlButton" | "Feedback" | "PlayButton" | "SeekBar"
> & {
	Slot: ComponentType<ChapterPlaylistSlotProps>
	Action: ComponentType<{ label: string; onPress: () => void; disabled?: boolean }>
	Byline: ComponentType<{ topic: PodcastEpisodeBylineTopic }>
	EpisodeLink: ComponentType<{ href: string; children: string }>
	Loading: ComponentType
}

/** Shows the request's pending, playable, or recoverable state inside the ordinary film dialog. */
export function RecentUpdatesVideoPlayer({
	videoRequest,
	elements,
}: {
	videoRequest: RecentUpdatesVideoRequest
	elements: RecentUpdatesVideoPlayerElements
}) {
	const [result, setResult] = useState<RecentUpdatesVideoResponse | null>(null)
	const [failed, setFailed] = useState(false)
	const [attempt, setAttempt] = useState(0)
	const { Group, Loading, Action, Feedback, Text } = elements
	useEffect(() => {
		let disposed = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const signal = videoRequest.controller.signal
		async function observe(read: Promise<RecentUpdatesVideoResponse>) {
			try {
				const next = await read
				if (disposed || signal.aborted) {
					return
				}
				if (next.status === "pending") {
					timer = setTimeout(() => void observe(fetchRecentUpdatesVideo(videoRequest.query, false, signal)), 1500)
				} else {
					setResult(next)
				}
			} catch {
				if (!disposed && !signal.aborted) {
					setFailed(true)
				}
			}
		}
		void observe(attempt ? fetchRecentUpdatesVideo(videoRequest.query, true, signal) : videoRequest.read)
		return () => {
			disposed = true
			clearTimeout(timer)
		}
	}, [videoRequest, attempt])

	// A speech failure returns playable chapters. Only a failed selection needs a retry.
	if (failed) {
		return (
			<Group className="gap-3">
				<Feedback isLoading={false} errorMessage="Couldn’t load the Brews News reel." />
				<Action
					label="Try again"
					onPress={() => {
						setFailed(false)
						setAttempt(attempt + 1)
					}}
				/>
			</Group>
		)
	}
	if (!result) {
		return <Loading />
	}
	if (!result.chapters.length) {
		return <Text className="text-sm text-muted-foreground">No film chapters for this period.</Text>
	}
	return <ChapterPlaylistPlayer videoRequest={videoRequest} reel={result} elements={elements} />
}

/** Preload the next chapter, or the intro for replay, once the outgoing frame is free. */
function toPlaylistSlots(index: number, count: number, heldIndex: number | null, ended: boolean, isPresented: boolean) {
	const spare = heldIndex ?? (ended ? 0 : index + 1)
	return isPresented || spare === index || spare >= count ? [index] : [index, spare]
}

function ChapterPlaylistPlayer({
	videoRequest,
	reel,
	elements,
}: {
	videoRequest: RecentUpdatesVideoRequest
	reel: RecentUpdatesVideoResponse
	elements: RecentUpdatesVideoPlayerElements
}) {
	const items = useMemo(() => toChapterPlaylist(videoRequest.query, reel), [videoRequest.query, reel])
	const { Group, Text, Feedback, Slot, SeekBar, EpisodeLink, Byline } = elements
	const [index, setIndex] = useState(0)
	// Fullscreen and picture-in-picture belong to the presented view until the reader returns.
	const [isPresented, setIsPresented] = useState(false)
	const [activeSlot, setActiveSlot] = useState(0)
	const [readyId, setReadyId] = useState<string | null>(null)
	const [previousIndex, setPreviousIndex] = useState<number | null>(null)
	const [playing, setPlaying] = useState(true)
	const [itemPositionSeconds, setItemPositionSeconds] = useState(0)
	const [rate, setRate] = useState(1)
	const [muted, setMuted] = useState(false)
	const { shown: captions, toggle: toggleCaptions } = useTopicVideoCaptions()
	const [ended, setEnded] = useState(false)
	const [failed, setFailed] = useState(false)
	const [seek, setSeek] = useState<ChapterPlaylistSlotProps["seek"]>(null)
	const [controls, setControls] = useState<TopicVideoSurfaceControls>({
		enterFullscreen: null,
		enterPictureInPicture: null,
	})

	// Ignore an outgoing slot's callbacks, including a late time update after a skip or close.
	const item = items[index]!
	const activeId = useRef<string | null>(item.id)
	const scrubbed = useRef(false)
	const startedChapterIds = useRef(new Set<string>())
	const consumedFindingIds = useRef(new Set<string>())
	// The request aborts when the dialog closes, including in Strict Mode.
	const limit = items.length
	const segments = useMemo(() => toChapterPlaylistSegments(items), [items])
	const shouldReportPlayback = !videoRequest.fixtureMediaPath
	const chapter = item.chapter
	const itemDurationSeconds = item.endSeconds - item.startSeconds
	const blocked = activeId.current !== item.id
	function move(target: number, offset = 0, resume = true) {
		const next = items[target]
		if (!next) {
			return
		}
		activeId.current = next.id
		scrubbed.current = offset > 0
		setPreviousIndex(target === index || isPresented ? null : index)
		if (target !== index && !isPresented) {
			setActiveSlot((slot) => 1 - slot)
		}
		setIndex(target)
		setReadyId(null)
		setItemPositionSeconds(offset)
		setEnded(false)
		setFailed(false)
		setSeek({ id: next.id, seconds: next.startSeconds + offset })
		setPlaying(resume)
	}
	function finish() {
		if (activeId.current !== item.id || ended) {
			return
		}
		if (
			shouldReportPlayback &&
			!scrubbed.current &&
			videoRequest.userId &&
			chapter &&
			!consumedFindingIds.current.has(chapter.findingId)
		) {
			consumedFindingIds.current.add(chapter.findingId)
			void sendTopicFindingConsumed({ findingId: chapter.findingId, isConsumed: true, cause: "playback" })
		}
		if (index + 1 < limit) {
			move(index + 1, 0, playing)
		} else {
			activeId.current = null
			setItemPositionSeconds(itemDurationSeconds)
			setPlaying(false)
			setEnded(true)
		}
	}
	// Seeking and skipping both use the whole reel clock, including the host recordings.
	const playlistDurationSeconds = segments.at(-1)!.endSeconds
	const playlistPositionSeconds = segments[index]!.startSeconds + Math.min(itemPositionSeconds, itemDurationSeconds)
	function seekTo(seconds: number) {
		const nextPosition = Math.max(0, Math.min(seconds, playlistDurationSeconds))
		if (ended && nextPosition === playlistDurationSeconds) {
			return
		}
		const target = toChapterIndexAt(segments, nextPosition)
		const offset = nextPosition - segments[target]!.startSeconds
		if (target === index) {
			activeId.current = item.id
			scrubbed.current = true
			setEnded(false)
			setSeek({ id: item.id, seconds: toChapterSourceTime(item, offset) })
			setItemPositionSeconds(offset)
		} else {
			move(target, offset, playing)
		}
		if (nextPosition === playlistDurationSeconds) {
			activeId.current = null
			setEnded(true)
			setPlaying(false)
		}
	}

	// The two slot keys identify views, so returning from a presentation can preload without replacing the picture.
	const holding = !isPresented && !ended && previousIndex !== null && readyId !== item.id
	const slots = toPlaylistSlots(index, limit, holding ? previousIndex : null, ended, isPresented)
	const timeline = {
		id: videoRequest.query.anchor,
		segments,
		durationSeconds: playlistDurationSeconds,
		positionSeconds: playlistPositionSeconds,
		onSeek: seekTo,
	}
	return (
		<Group className="flex flex-col gap-3">
			<TopicVideoPlayback
				elements={elements}
				surface={
					<Group className="relative aspect-video overflow-hidden rounded-lg bg-hero">
						{slots.map((i) => {
							const media = items[i]!
							const active = i === index
							const current = () => active && activeId.current === media.id && !videoRequest.controller.signal.aborted
							return (
								<Slot
									key={active ? activeSlot : 1 - activeSlot}
									item={media}
									fixtureMediaPath={videoRequest.fixtureMediaPath}
									active={active}
									visible={active ? !holding : holding}
									playing={active && playing && !ended}
									muted={muted || !active}
									captions={captions && active}
									rate={rate}
									seek={active ? seek : null}
									onReady={() => {
										if (current()) {
											setReadyId(media.id)
										}
									}}
									onTime={(seconds) => {
										if (current() && playing) {
											setItemPositionSeconds(Math.max(0, seconds - item.startSeconds))
											if (seconds >= item.endSeconds) {
												finish()
											}
										}
									}}
									onStarted={() => {
										if (
											current() &&
											shouldReportPlayback &&
											chapter &&
											!startedChapterIds.current.has(chapter.chapterId)
										) {
											startedChapterIds.current.add(chapter.chapterId)
											void sendRecentUpdatesVideoPlayed(videoRequest.query, chapter.chapterId).catch(() => {})
										}
									}}
									onEnded={() => {
										if (current()) {
											finish()
										}
									}}
									onBlocked={() => {
										if (current()) {
											setPlaying(false)
										}
									}}
									onError={() => {
										if (current()) {
											setFailed(true)
											setPlaying(false)
										}
									}}
									onControls={setControls}
									onPresentationChange={(open) => {
										if (current() || (active && ended && !open && !videoRequest.controller.signal.aborted)) {
											setIsPresented(open)
											setPreviousIndex(null)
										}
									}}
								/>
							)
						})}
					</Group>
				}
				label={playing ? "Pause" : "Play"}
				isPlaying={playing}
				onTogglePlayback={() => (ended ? move(0) : setPlaying(!playing))}
				feedback={
					<Feedback
						isLoading={!ended && !failed && readyId !== item.id}
						errorMessage={failed ? "This recording is unavailable." : null}
					/>
				}
				seekBar={<SeekBar timeline={timeline} />}
				playbackRate={rate}
				onSpeedPress={() => setRate(toNextPlaybackRate(rate))}
				onSkip={(offset) => seekTo(playlistPositionSeconds + offset)}
				captions={captions}
				onToggleCaptions={toggleCaptions}
				muted={muted}
				onToggleMuted={() => setMuted(!muted)}
				surfaceControls={blocked ? { enterPictureInPicture: null, enterFullscreen: null } : controls}
			/>
			{item.kind !== "chapter" && captions && <Text className="text-sm">{item.text}</Text>}
			{chapter && (
				<Group className="flex flex-col items-start gap-1.5">
					{chapter.pagePath ? (
						<EpisodeLink href={chapter.pagePath}>
							{chapter.episodeTitle ?? `Episode ${chapter.episodeNumber}`}
						</EpisodeLink>
					) : (
						<Text className="font-display text-lg leading-tight">{chapter.episodeTitle ?? "Coffee Break podcast"}</Text>
					)}
					<Byline
						topic={{
							id: chapter.topicId,
							name: chapter.topicName,
							owner: chapter.owner ?? null,
							teamLink: chapter.teamLink ?? null,
						}}
					/>
				</Group>
			)}
		</Group>
	)
}
