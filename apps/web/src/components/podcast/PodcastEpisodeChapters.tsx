import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { InspectionFindingThumbs } from "@carlnotes/core/components/InspectionFindingPopup"
import { PodcastEpisodeChapterStatus } from "@carlnotes/core/components/PodcastEpisodeChapterStatus"
import {
	type ChapterTopicFeed,
	isPodcastEpisodeChapterRatable,
	PodcastEpisodeChapters as SharedPodcastEpisodeChapters,
	toChapterInspectionFindingId,
	toPodcastEpisodeChapterPermalink,
	toPodcastEpisodeChapterSourceLabel,
	toPodcastEpisodeChapterTimesLabel,
} from "@carlnotes/core/components/PodcastEpisodeChapters"
import { usePodcastEpisodeChapterRating } from "@carlnotes/core/hooks/usePodcastEpisodeChapterRating"
import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { RatingThumbs } from "@/components/common/RatingThumbs"
import { InspectionFindingPopup } from "@/components/inspection/InspectionFindingPopup"
import { Popover, PopoverAnchor, PopoverTrigger } from "@/components/primitives/popover"
import { TopicResourceInfo } from "@/components/topic/TopicResourceInfo"
import {
	DASHED_ROW_CLASS,
	LIST_ROW_HIGHLIGHTED_CLASS,
	LIST_ROW_HOVER_CLASS,
	RANK_SLOT_CLASS,
	SCRIPTED_HIDDEN_CLASS,
} from "@/lib/styleClasses"
import { playPodcastEpisode } from "@/stores/podcastEpisodePlayerStore"
import { PodcastEpisodeChapterPill } from "./PodcastEpisodePill"

// where a chapter's thumbs sit in its row, over the row's click area. a phone shows no chapter thumbs
const THUMBS_SLOT_CLASS = "relative z-10 hidden shrink-0 items-center gap-2 pr-3 sm:flex"

export type { ChapterTopicFeed } from "@carlnotes/core/components/PodcastEpisodeChapters"

// the podcast episode, the player's chapter index or null if the episode is not loaded, whether the list is expanded,
// and what the chapters' topic finding notes read
type PodcastEpisodeChaptersProps = {
	podcastEpisode: PodcastEpisode
	playerChapterIndex: number | null
	isExpanded: boolean
	chapterTopicFeed: ChapterTopicFeed
}

/**
 * A podcast episode's chapters as a list. A row opens its topic finding's note, or the popup of the Inspection Finding
 * it narrates, and its title and its pill play the chapter.
 * Its thumbs rate the finding, or the chapter itself once its finding was filtered out. A reader who rates reads the
 * shown chapters' Inspection Findings in one request.
 */
export function PodcastEpisodeChapters({
	podcastEpisode,
	playerChapterIndex,
	isExpanded,
	chapterTopicFeed,
}: PodcastEpisodeChaptersProps) {
	return (
		<SharedPodcastEpisodeChapters
			podcastEpisode={podcastEpisode}
			playerChapterIndex={playerChapterIndex}
			isExpanded={isExpanded}
			chapterTopicFeed={chapterTopicFeed}
			inspectionTopicId={
				chapterTopicFeed.isRatable && isInspectionTopic(chapterTopicFeed.topic) ? chapterTopicFeed.topic.id : undefined
			}
			List={ChapterList}
			Row={PodcastEpisodeChapterRow}
		/>
	)
}

// retain every chapter in server-rendered HTML and collapse rows only after hydration
function ChapterList({ children }: { children: React.ReactNode }) {
	return (
		<ol aria-label="Chapters" className="-mx-4 sm:-mb-4">
			{children}
		</ol>
	)
}

// the podcast episode, the chapter, whether the player is at the chapter,
// whether the row hides until the list expands, and what the chapter's topic finding note reads
type PodcastEpisodeChapterRowProps = {
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	isPlayerChapter: boolean
	isHiddenUntilExpanded: boolean
	chapterTopicFeed: ChapterTopicFeed
}

// one chapter's row. a click on the row opens the note of the chapter's topic finding or the popup of its Inspection
// Finding, and a click on the title or the pill plays the chapter. a chapter whose finding the user cannot see plays
// from its whole row
function PodcastEpisodeChapterRow({
	podcastEpisode,
	chapter,
	isPlayerChapter,
	isHiddenUntilExpanded,
	chapterTopicFeed,
}: PodcastEpisodeChapterRowProps) {
	// the chapter's topic finding if the user sees it or the Inspection Finding it narrates, and whether its note or
	// popup is open
	const { topicFindings, isRatable } = chapterTopicFeed
	const chapterTopicFinding = topicFindings.find((topicFinding) => topicFinding.findingId === chapter.findingId)
	const inspectionFindingId = toChapterInspectionFindingId(chapter, chapterTopicFeed)
	const hasNote = Boolean(chapterTopicFinding || inspectionFindingId)
	const [isNoteOpen, setIsNoteOpen] = useState(false)

	// open the note from a click anywhere on the row except its buttons
	const handleRowClick = (event: React.MouseEvent<HTMLLIElement>): void => {
		if (hasNote && !(event.target as HTMLElement).closest("button, a")) {
			setIsNoteOpen(true)
		}
	}
	const chapterRow = (
		// biome-ignore lint/a11y/useKeyWithClickEvents: reachable by keyboard through the source line's trigger
		<li
			aria-current={isPlayerChapter ? "true" : undefined}
			onClick={handleRowClick}
			className={cn(
				DASHED_ROW_CLASS,
				LIST_ROW_HOVER_CLASS,
				"flex items-center",
				hasNote && "cursor-pointer",
				// the player's chapter stays highlighted
				isPlayerChapter && LIST_ROW_HIGHLIGHTED_CLASS,
				// every chapter is in the html. with JavaScript, the rows past the first few hide until the list expands
				isHiddenUntilExpanded && SCRIPTED_HIDDEN_CLASS,
			)}
		>
			{/* the chapter's number */}
			<span className={cn("text-muted-foreground", RANK_SLOT_CLASS)} aria-hidden="true">
				<span className={cn("font-display text-sm tabular-nums", isPlayerChapter && "text-link font-bold")}>
					{chapter.position + 1}
				</span>
			</span>
			{/* the chapter's title, which plays the chapter, and its source and times, which open the note or popup.
			    with neither, the title's click area covers the row */}
			<div className="min-w-0 flex-1 py-3 pr-3 pl-9">
				<div className="flex items-center gap-2 text-sm font-bold">
					<button
						type="button"
						onClick={() => void playPodcastEpisode(podcastEpisode, chapter.startSeconds)}
						className={cn(
							// a 24-pixel-tall target that grows up into the row's padding, clear of the source label below
							"-mt-1 truncate pt-1 text-left hover:underline",
							!hasNote && "after:absolute after:inset-0",
							isPlayerChapter && "text-link",
						)}
					>
						{chapter.title}
					</button>
				</div>
				{/* the source and times, then the pill that plays the chapter, over the row's click area. the pills wrap
				under the source on a narrow line */}
				<div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
					<ChapterSourceLine chapter={chapter} hasNote={hasNote} topicId={chapterTopicFeed.topic.id} />
					<PodcastEpisodeChapterPill
						podcastEpisode={podcastEpisode}
						chapter={chapter}
						className="relative z-10 shrink-0"
					/>
				</div>
			</div>
			{/* the thumbs over the row's click area, which rate the chapter's finding,
			    or the chapter itself once its finding was filtered out */}
			{isRatable && !isHiddenUntilExpanded && (
				<ChapterRowThumbs
					podcastEpisode={podcastEpisode}
					chapter={chapter}
					chapterTopicFinding={chapterTopicFinding}
					inspectionFindingId={inspectionFindingId}
					chapterTopicFeed={chapterTopicFeed}
				/>
			)}
			{/* the note of the chapter's topic finding, or the popup of its Inspection Finding */}
			{chapterTopicFinding && (
				<ChapterTopicFindingNote
					podcastEpisode={podcastEpisode}
					topicFinding={chapterTopicFinding}
					isNoteOpen={isNoteOpen}
					chapterTopicFeed={chapterTopicFeed}
				/>
			)}
			{inspectionFindingId && (
				<ChapterInspectionFindingPopup
					podcastEpisode={podcastEpisode}
					chapter={chapter}
					inspectionFindingId={inspectionFindingId}
					isPopupOpen={isNoteOpen}
					chapterTopicFeed={chapterTopicFeed}
				/>
			)}
		</li>
	)

	// a chapter with a finding is the anchor of the finding's note or popup
	return hasNote ? (
		<Popover open={isNoteOpen} onOpenChange={setIsNoteOpen}>
			{chapterRow}
		</Popover>
	) : (
		chapterRow
	)
}

// show the status before the source and times. link directly to the code when no popup is available
function ChapterSourceLine({
	chapter,
	hasNote,
	topicId,
}: {
	chapter: PodcastEpisodeChapter
	hasNote: boolean
	topicId: string
}) {
	// use the same status and source for every way to open a chapter
	const chapterSourceLabel = toPodcastEpisodeChapterSourceLabel(chapter)
	const chapterStatusLabel = <PodcastEpisodeChapterStatus topicId={topicId} chapter={chapter} shouldAppendSeparator />
	const chapterPermalink = toPodcastEpisodeChapterPermalink(chapter)
	if (hasNote) {
		return (
			// the source label, a 24-pixel-tall target that grows down into the row's padding, clear of the title
			<PopoverTrigger asChild>
				<button type="button" className="-mb-2 min-w-0 truncate pb-2 text-left">
					{chapterStatusLabel}
					{chapterSourceLabel}
				</button>
			</PopoverTrigger>
		)
	}

	// the file and lines over the row's click area, then the times, or the source label alone
	return chapterPermalink ? (
		<span className="min-w-0 truncate">
			{chapterStatusLabel}
			<AnchorLink href={chapterPermalink.url} className="hover:text-foreground relative z-10 underline">
				{chapterPermalink.label}
			</AnchorLink>
			{` · ${toPodcastEpisodeChapterTimesLabel(chapter)}`}
		</span>
	) : (
		<span className="min-w-0 truncate">
			{chapterStatusLabel}
			{chapterSourceLabel}
		</span>
	)
}

// the thumbs over a chapter row's click area, which rate the chapter's Inspection Finding or topic finding, or the
// chapter itself once its finding was filtered out. a chapter with none of them shows no thumbs
function ChapterRowThumbs({
	podcastEpisode,
	chapter,
	chapterTopicFinding,
	inspectionFindingId,
	chapterTopicFeed: { topic, topicFeedHandlers },
}: {
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	chapterTopicFinding: TopicFinding | undefined
	inspectionFindingId: string | undefined
	chapterTopicFeed: ChapterTopicFeed
}) {
	const ariaLabelSuffix = `, chapter ${chapter.position + 1}`
	if (!chapterTopicFinding && !inspectionFindingId && !isPodcastEpisodeChapterRatable(chapter)) {
		return null
	}
	return (
		<div className={THUMBS_SLOT_CLASS}>
			{inspectionFindingId ? (
				<InspectionFindingThumbs
					topicId={topic.id}
					inspectionFindingId={inspectionFindingId}
					ariaLabelSuffix={ariaLabelSuffix}
					Thumbs={RatingThumbs}
				/>
			) : chapterTopicFinding ? (
				<RatingThumbs
					rating={chapterTopicFinding.rating}
					onRate={(rating) => topicFeedHandlers.rateTopicFinding(chapterTopicFinding.findingId, rating)}
					ariaLabelSuffix={ariaLabelSuffix}
				/>
			) : (
				<PodcastEpisodeChapterThumbs podcastEpisodeId={podcastEpisode.id} chapter={chapter} />
			)}
		</div>
	)
}

// the podcast episode whose chapter pill the note shows, the chapter's topic finding, whether its note is open,
// and what the note reads
type ChapterTopicFindingNoteProps = {
	podcastEpisode: PodcastEpisode
	topicFinding: TopicFinding
	isNoteOpen: boolean
	chapterTopicFeed: ChapterTopicFeed
}

/**
 * A chapter's topic finding note, anchored at its row's right edge.
 * The note mounts only while open, so its link preview loads then.
 */
export function ChapterTopicFindingNote({
	podcastEpisode,
	topicFinding,
	isNoteOpen,
	chapterTopicFeed,
}: ChapterTopicFindingNoteProps) {
	const { topic, isRatable, isBookmarkable, topicFeedHandlers } = chapterTopicFeed
	return (
		<>
			<PopoverAnchor className="pointer-events-none absolute top-1.5 right-1 size-11 sm:size-8" />
			{isNoteOpen && (
				<TopicResourceInfo
					resource={topicFinding}
					topicFindingRank={null}
					podcastEpisode={podcastEpisode}
					topic={topic}
					isRatable={isRatable}
					isBookmarkable={isBookmarkable}
					topicFeedHandlers={topicFeedHandlers}
				/>
			)}
		</>
	)
}

/**
 * The popup of the Inspection Finding a chapter narrates, anchored at its row's right edge. The popup mounts only while
 * open, so the finding loads then if the findings list does not hold it.
 */
export function ChapterInspectionFindingPopup({
	podcastEpisode,
	chapter,
	inspectionFindingId,
	isPopupOpen,
	chapterTopicFeed,
}: {
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	inspectionFindingId: string
	isPopupOpen: boolean
	chapterTopicFeed: ChapterTopicFeed
}) {
	return (
		<>
			<PopoverAnchor className="pointer-events-none absolute top-1.5 right-1 size-11 sm:size-8" />
			{isPopupOpen && (
				<InspectionFindingPopup
					topic={chapterTopicFeed.topic}
					inspectionFindingId={inspectionFindingId}
					isRatable={chapterTopicFeed.isRatable}
					podcastEpisode={podcastEpisode}
					chapter={chapter}
				/>
			)}
		</>
	)
}

// the podcast episode and the chapter that the thumbs rate
type PodcastEpisodeChapterThumbsProps = { podcastEpisodeId: string; chapter: PodcastEpisodeChapter }

// the thumbs that rate a chapter whose finding was filtered out.
// the new rating shows at once and goes back if it fails to save
function PodcastEpisodeChapterThumbs({ podcastEpisodeId, chapter }: PodcastEpisodeChapterThumbsProps) {
	const { rating, isSaving, rate } = usePodcastEpisodeChapterRating(podcastEpisodeId, chapter)
	return (
		<RatingThumbs
			rating={rating}
			isDisabled={isSaving}
			onRate={(nextRating) => void rate(nextRating)}
			ariaLabelSuffix={`, chapter ${chapter.position + 1}`}
		/>
	)
}
