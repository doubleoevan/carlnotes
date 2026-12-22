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
import { useVisitAction, visitAction } from "../lib/visitActions"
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
	useVisitAction("visit_recent_updates_video_opened", videoRequest.fixtureMediaPath ? null : videoRequest)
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
	return <ChapterPlaylistPlayer videoRequest={videoRequest} recentUpdatesVideo={result} elements={elements} />
}

/** Preload the next chapter, or the intro for replay, once the outgoing frame is free. */
function toPlaylistSlots(index: number, count: number, heldIndex: number | null, ended: boolean, isPresented: boolean) {
	const spare = heldIndex ?? (ended ? 0 : index + 1)
	return isPresented || spare === index || spare >= count ? [index] : [index, spare]
}

function ChapterPlaylistPlayer({
	videoRequest,
	recentUpdatesVideo,
	elements,
}: {
	videoRequest: RecentUpdatesVideoRequest
	recentUpdatesVideo: RecentUpdatesVideoResponse
	elements: RecentUpdatesVideoPlayerElements
}) {
	const playlistItems = useMemo(
		() => toChapterPlaylist(videoRequest.query, recentUpdatesVideo),
		[videoRequest.query, recentUpdatesVideo],
	)
	const { Group, Text, Feedback, Slot, SeekBar, EpisodeLink, Byline } = elements
	const [playlistIndex, setPlaylistIndex] = useState(0)
	// Fullscreen and picture-in-picture belong to the presented view until the reader returns.
	const [isPresented, setIsPresented] = useState(false)
	const [activeSlot, setActiveSlot] = useState(0)
	const [readyId, setReadyId] = useState<string | null>(null)
	const [previousIndex, setPreviousIndex] = useState<number | null>(null)
	const [isPlaylistPlaying, setPlaylistPlaying] = useState(true)
	const [itemPositionSeconds, setItemPositionSeconds] = useState(0)
	const [playbackRate, setPlaybackRate] = useState(1)
	const [isPlaylistMuted, setPlaylistMuted] = useState(false)
	const { shown: areCaptionsShown, toggle: toggleCaptions } = useTopicVideoCaptions()
	const [hasPlaylistEnded, setPlaylistEnded] = useState(false)
	const [hasPlaybackFailed, setPlaybackFailed] = useState(false)
	const [pendingSeek, setPendingSeek] = useState<ChapterPlaylistSlotProps["seek"]>(null)
	const [playbackControls, setControls] = useState<TopicVideoSurfaceControls>({
		enterFullscreen: null,
		enterPictureInPicture: null,
	})

	// Ignore an outgoing slot's callbacks, including a late time update after a skip or close.
	const playlistItem = requirePlaylistItem(playlistItems, playlistIndex)
	const activeId = useRef<string | null>(playlistItem.id)
	const hasSeekedInItem = useRef(false)
	const startedChapterIds = useRef(new Set<string>())
	const consumedFindingIds = useRef(new Set<string>())
	// The request aborts when the dialog closes, including in Strict Mode.
	const playlistLength = playlistItems.length
	const playlistSegments = useMemo(() => toChapterPlaylistSegments(playlistItems), [playlistItems])
	const shouldReportPlayback = !videoRequest.fixtureMediaPath
	const hasReportedPlaylistPlay = useRef(false)
	const hasReportedPlaylistCompletion = useRef(false)
	const chapter = playlistItem.chapter
	const itemDurationSeconds = playlistItem.endSeconds - playlistItem.startSeconds
	const isPlaybackBlocked = activeId.current !== playlistItem.id
	function moveToPlaylistItem(targetItemIndex: number, offsetSeconds = 0, shouldResume = true) {
		const nextPlaylistItem = playlistItems[targetItemIndex]
		if (!nextPlaylistItem) {
			return
		}
		activeId.current = nextPlaylistItem.id
		hasSeekedInItem.current = offsetSeconds > 0
		setPreviousIndex(targetItemIndex === playlistIndex || isPresented ? null : playlistIndex)
		if (targetItemIndex !== playlistIndex && !isPresented) {
			setActiveSlot((slot) => 1 - slot)
		}
		setPlaylistIndex(targetItemIndex)
		setReadyId(null)
		setItemPositionSeconds(offsetSeconds)
		setPlaylistEnded(false)
		setPlaybackFailed(false)
		setPendingSeek({ id: nextPlaylistItem.id, seconds: nextPlaylistItem.startSeconds + offsetSeconds })
		setPlaylistPlaying(shouldResume)
	}
	function finish() {
		if (activeId.current !== playlistItem.id || hasPlaylistEnded) {
			return
		}
		if (
			shouldReportPlayback &&
			!hasSeekedInItem.current &&
			videoRequest.userId &&
			chapter &&
			!consumedFindingIds.current.has(chapter.findingId)
		) {
			consumedFindingIds.current.add(chapter.findingId)
			void sendTopicFindingConsumed({ findingId: chapter.findingId, isConsumed: true, cause: "playback" })
		}
		if (playlistIndex + 1 < playlistLength) {
			moveToPlaylistItem(playlistIndex + 1, 0, isPlaylistPlaying)
		} else {
			if (hasReportedPlaylistPlay.current && !hasReportedPlaylistCompletion.current && !hasSeekedInItem.current) {
				hasReportedPlaylistCompletion.current = true
				visitAction("visit_recent_updates_video_completed")
			}
			activeId.current = null
			setItemPositionSeconds(itemDurationSeconds)
			setPlaylistPlaying(false)
			setPlaylistEnded(true)
		}
	}
	// Seeking and skipping both use the whole recent updates video clock, including the host recordings.
	const playlistDurationSeconds = playlistSegments.at(-1)?.endSeconds ?? 0
	const playlistPositionSeconds =
		(playlistSegments[playlistIndex]?.startSeconds ?? 0) + Math.min(itemPositionSeconds, itemDurationSeconds)
	function seekTo(playlistTimeSeconds: number) {
		const nextPositionSeconds = Math.max(0, Math.min(playlistTimeSeconds, playlistDurationSeconds))
		if (hasPlaylistEnded && nextPositionSeconds === playlistDurationSeconds) {
			return
		}
		const targetItemIndex = toChapterIndexAt(playlistSegments, nextPositionSeconds)
		const segmentOffsetSeconds = nextPositionSeconds - (playlistSegments[targetItemIndex]?.startSeconds ?? 0)
		if (targetItemIndex === playlistIndex) {
			activeId.current = playlistItem.id
			hasSeekedInItem.current = true
			setPlaylistEnded(false)
			setPendingSeek({ id: playlistItem.id, seconds: toChapterSourceTime(playlistItem, segmentOffsetSeconds) })
			setItemPositionSeconds(segmentOffsetSeconds)
		} else {
			moveToPlaylistItem(targetItemIndex, segmentOffsetSeconds, isPlaylistPlaying)
		}
		if (nextPositionSeconds === playlistDurationSeconds) {
			activeId.current = null
			setPlaylistEnded(true)
			setPlaylistPlaying(false)
		}
	}

	// The two slot keys identify views, so returning from a presentation can preload without replacing the picture.
	const shouldShowPreviousItem =
		!isPresented && !hasPlaylistEnded && previousIndex !== null && readyId !== playlistItem.id
	const playlistSlots = toPlaylistSlots(
		playlistIndex,
		playlistLength,
		shouldShowPreviousItem ? previousIndex : null,
		hasPlaylistEnded,
		isPresented,
	)
	const timeline = {
		id: videoRequest.query.anchor,
		segments: playlistSegments,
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
						{playlistSlots.map((i) => {
							const playlistMedia = playlistItems[i]
							if (!playlistMedia) {
								return null
							}
							const isActiveSlot = i === playlistIndex
							const isCurrentSlot = () =>
								isActiveSlot && activeId.current === playlistMedia.id && !videoRequest.controller.signal.aborted
							return (
								<Slot
									key={isActiveSlot ? activeSlot : 1 - activeSlot}
									item={playlistMedia}
									fixtureMediaPath={videoRequest.fixtureMediaPath}
									active={isActiveSlot}
									visible={isActiveSlot ? !shouldShowPreviousItem : shouldShowPreviousItem}
									playing={isActiveSlot && isPlaylistPlaying && !hasPlaylistEnded}
									muted={isPlaylistMuted || !isActiveSlot}
									captions={areCaptionsShown && isActiveSlot}
									rate={playbackRate}
									seek={isActiveSlot ? pendingSeek : null}
									onReady={() => {
										if (isCurrentSlot()) {
											setReadyId(playlistMedia.id)
										}
									}}
									onTime={(sourceTimeSeconds) => {
										if (isCurrentSlot() && isPlaylistPlaying) {
											setItemPositionSeconds(Math.max(0, sourceTimeSeconds - playlistItem.startSeconds))
											if (sourceTimeSeconds >= playlistItem.endSeconds) {
												finish()
											}
										}
									}}
									onStarted={() => {
										if (isCurrentSlot() && shouldReportPlayback && !hasReportedPlaylistPlay.current) {
											hasReportedPlaylistPlay.current = true
											visitAction("visit_recent_updates_video_played")
										}
										if (
											isCurrentSlot() &&
											shouldReportPlayback &&
											chapter &&
											!startedChapterIds.current.has(chapter.chapterId)
										) {
											startedChapterIds.current.add(chapter.chapterId)
											void sendRecentUpdatesVideoPlayed(videoRequest.query, chapter.chapterId).catch(() => {})
										}
									}}
									onEnded={() => {
										if (isCurrentSlot()) {
											finish()
										}
									}}
									onBlocked={() => {
										if (isCurrentSlot()) {
											setPlaylistPlaying(false)
										}
									}}
									onError={() => {
										if (isCurrentSlot()) {
											setPlaybackFailed(true)
											setPlaylistPlaying(false)
										}
									}}
									onControls={setControls}
									onPresentationChange={(isSlotPresented) => {
										if (
											isCurrentSlot() ||
											(isActiveSlot && hasPlaylistEnded && !isSlotPresented && !videoRequest.controller.signal.aborted)
										) {
											setIsPresented(isSlotPresented)
											setPreviousIndex(null)
										}
									}}
								/>
							)
						})}
					</Group>
				}
				label={isPlaylistPlaying ? "Pause" : "Play"}
				isPlaying={isPlaylistPlaying}
				onTogglePlayback={() => (hasPlaylistEnded ? moveToPlaylistItem(0) : setPlaylistPlaying(!isPlaylistPlaying))}
				feedback={
					<Feedback
						isLoading={!hasPlaylistEnded && !hasPlaybackFailed && readyId !== playlistItem.id}
						errorMessage={hasPlaybackFailed ? "This recording is unavailable." : null}
					/>
				}
				seekBar={<SeekBar timeline={timeline} />}
				playbackRate={playbackRate}
				onSpeedPress={() => setPlaybackRate(toNextPlaybackRate(playbackRate))}
				onSkip={(offset) => seekTo(playlistPositionSeconds + offset)}
				captions={areCaptionsShown}
				onToggleCaptions={toggleCaptions}
				muted={isPlaylistMuted}
				onToggleMuted={() => setPlaylistMuted(!isPlaylistMuted)}
				surfaceControls={isPlaybackBlocked ? { enterPictureInPicture: null, enterFullscreen: null } : playbackControls}
			/>
			{playlistItem.kind !== "chapter" && areCaptionsShown && <Text className="text-sm">{playlistItem.text}</Text>}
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

function requirePlaylistItem<PlaylistItem>(
	playlistItems: readonly PlaylistItem[],
	playlistIndex: number,
): PlaylistItem {
	const playlistItem = playlistItems[playlistIndex]
	if (!playlistItem) {
		throw new Error("Missing recent updates video item")
	}
	return playlistItem
}
