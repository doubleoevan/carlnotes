import {
	type PlaybackSegment,
	type PlaybackTimeline,
	type PodcastEpisodeSeekBarElements,
	type PodcastEpisodeSeekBarProps,
	PodcastEpisodeSeekBar as SharedPodcastEpisodeSeekBar,
	toPlaybackTimeline,
} from "@carlnotes/core/components/PodcastEpisodeSeekBar"
import { toChapterIndexAt } from "@carlnotes/core/lib/podcastEpisodePlayback"
import { type PointerEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react"
import { PodcastEpisodeChapterPreview } from "./PodcastEpisodeChapterPreview"

// the chapter segments of a seek bar, in the chapters' order
const CHAPTER_SEGMENT_SELECTOR = "[data-chapter-segment]"

// delay opening until hover settles and leave time to cross from the bar to the preview
const CHAPTER_PREVIEW_OPEN_DELAY_MS = 200
const CHAPTER_PREVIEW_CLOSE_DELAY_MS = 300

const elements: PodcastEpisodeSeekBarElements = {
	Group: ({ children, className }) => <div className={className}>{children}</div>,
	Text: ({ children, className }) => <span className={className}>{children}</span>,
	Segment: ({ weight, percent }) => (
		<div
			aria-hidden="true"
			data-chapter-segment
			className="bg-muted h-1.5 overflow-hidden rounded-full"
			style={{ flex: `${weight} 1 0` }}
		>
			<div className="bg-primary h-full" style={{ width: `${percent}%` }} />
		</div>
	),
	Track: ({ children, positionSeconds, durationSeconds, onSeek }) => (
		<div className="relative flex flex-1 gap-1 rounded-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring">
			{children}
			<input
				type="range"
				aria-label="Seek"
				aria-keyshortcuts="Enter"
				aria-description="Press Enter to show the current chapter source."
				min={0}
				max={durationSeconds}
				value={positionSeconds}
				onChange={(event) => onSeek(Number(event.target.value))}
				className="absolute inset-x-0 -inset-y-3 cursor-pointer opacity-0"
			/>
		</div>
	),
}

// a chapter and its live seek bar segment, which anchors the preview through layout changes
type ChapterSegment = { source: NonNullable<PlaybackSegment["source"]>; chapterSegmentRef: { current: Element } }
type ShownChapterSegment = ChapterSegment & { seekInput?: HTMLInputElement }

/**
 * Adapts the segmented seek bar to a browser range input with chapter previews for pointer and keyboard navigation.
 */
export function PodcastEpisodeSeekBar(props: PodcastEpisodeSeekBarProps) {
	// reset pending and visible previews when a player switches to another episode
	const timeline = toPlaybackTimeline(props)
	return <PodcastEpisodeSeekBarFrame key={timeline.id} timeline={timeline} />
}

function PodcastEpisodeSeekBarFrame({ timeline }: { timeline: PlaybackTimeline }) {
	// the range input covers the segments, so the frame matches the pointer's position to a chapter
	const { segments } = timeline
	const [shownChapterSegment, setShownChapterSegment] = useState<ShownChapterSegment | null>(null)
	const restingChapterSegmentRef = useRef<ChapterSegment | null>(null)
	const openTimeoutRef = useRef<number | undefined>(undefined)
	const closeTimeoutRef = useRef<number | undefined>(undefined)

	// stop both timers when the player goes away
	useEffect(
		() => () => {
			window.clearTimeout(openTimeoutRef.current)
			window.clearTimeout(closeTimeoutRef.current)
		},
		[],
	)

	// cancel dismissal when the pointer enters the preview or returns to the seek bar
	function keepChapterPreviewOpen(): void {
		window.clearTimeout(closeTimeoutRef.current)
		closeTimeoutRef.current = undefined
	}

	// dismiss the preview and cancel either pending transition
	function dismissChapterPreview(): void {
		keepChapterPreviewOpen()
		window.clearTimeout(openTimeoutRef.current)
		openTimeoutRef.current = undefined
		setShownChapterSegment(null)
	}

	// a brief delay keeps the preview open while the pointer crosses the gap above the bar
	function scheduleChapterPreviewDismissal(): void {
		window.clearTimeout(openTimeoutRef.current)
		openTimeoutRef.current = undefined
		if (shownChapterSegment && !shownChapterSegment.seekInput) {
			closeTimeoutRef.current ??= window.setTimeout(dismissChapterPreview, CHAPTER_PREVIEW_CLOSE_DELAY_MS)
		}
	}

	// follow the pointer along the range input. the portalled preview also bubbles through this frame
	function handlePointerMove(event: PointerEvent<HTMLFieldSetElement>): void {
		if (
			event.pointerType === "touch" ||
			shownChapterSegment?.seekInput ||
			!(event.target instanceof Node) ||
			!event.currentTarget.contains(event.target)
		) {
			return
		}
		const chapterSegment = toChapterSegmentAt(event, segments)
		if (!chapterSegment) {
			scheduleChapterPreviewDismissal()
			return
		}

		// switch an open preview to the new chapter immediately
		keepChapterPreviewOpen()
		if (shownChapterSegment) {
			if (shownChapterSegment.chapterSegmentRef.current !== chapterSegment.chapterSegmentRef.current) {
				setShownChapterSegment(chapterSegment)
			}
			return
		}

		// show the chapter the pointer rests on after the hover delay
		restingChapterSegmentRef.current = chapterSegment
		openTimeoutRef.current ??= window.setTimeout(() => {
			openTimeoutRef.current = undefined
			setShownChapterSegment(restingChapterSegmentRef.current)
		}, CHAPTER_PREVIEW_OPEN_DELAY_MS)
	}

	// open the source for the seek position without changing playback
	function handleSeekKeyDown(event: ReactKeyboardEvent<HTMLFieldSetElement>): void {
		const seekInput = event.target
		if (event.key !== "Enter" || !(seekInput instanceof HTMLInputElement) || seekInput.type !== "range") {
			return
		}

		// use the same chapter selection as playback and position the preview by its segment
		const chapterIndex = toChapterIndexAt(segments, Number(seekInput.value))
		const source = segments[chapterIndex]?.source
		const segment = event.currentTarget.querySelectorAll(CHAPTER_SEGMENT_SELECTOR)[chapterIndex]
		if (!source || !segment) {
			return
		}

		// cancel pending pointer work and move focus to the source link in the preview
		event.preventDefault()
		dismissChapterPreview()
		setShownChapterSegment({ source, chapterSegmentRef: { current: segment }, seekInput })
	}

	// return to the seek input when Escape dismisses a keyboard-opened preview
	function handlePreviewEscape(event: KeyboardEvent): void {
		const seekInput = shownChapterSegment?.seekInput
		if (seekInput) {
			event.preventDefault()
			dismissChapterPreview()
			seekInput.focus()
		}
	}

	return (
		<fieldset
			className="relative min-w-0"
			aria-label="Chapter playback"
			onPointerMove={handlePointerMove}
			onPointerLeave={scheduleChapterPreviewDismissal}
			onKeyDown={handleSeekKeyDown}
		>
			<SharedPodcastEpisodeSeekBar timeline={timeline} elements={elements} />
			{/* remount an open preview when switching from hover to keyboard focus */}
			{shownChapterSegment && (
				<PodcastEpisodeChapterPreview
					key={shownChapterSegment.seekInput ? "keyboard" : "pointer"}
					{...shownChapterSegment.source}
					chapterSegmentRef={shownChapterSegment.chapterSegmentRef}
					shouldFocusSource={Boolean(shownChapterSegment.seekInput)}
					onPointerEnter={keepChapterPreviewOpen}
					onPointerLeave={scheduleChapterPreviewDismissal}
					onDismiss={dismissChapterPreview}
					onEscapeKeyDown={handlePreviewEscape}
				/>
			)}
		</fieldset>
	)
}

// the chapter and live segment under the pointer, or null off the seek control
function toChapterSegmentAt(
	event: PointerEvent<HTMLFieldSetElement>,
	segmentsData: PlaybackSegment[],
): ChapterSegment | null {
	// the time labels beside the seek control have no chapter
	if (!(event.target instanceof HTMLInputElement)) {
		return null
	}

	// the first segment that ends at or after the pointer, so the gap before a segment is the segment's own
	const segments = event.currentTarget.querySelectorAll(CHAPTER_SEGMENT_SELECTOR)
	for (const [index, segment] of segments.entries()) {
		const source = segmentsData[index]?.source
		if (event.clientX <= segment.getBoundingClientRect().right) {
			return source ? { source, chapterSegmentRef: { current: segment } } : null
		}
	}
	return null
}
