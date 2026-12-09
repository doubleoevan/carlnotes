import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { PodcastEpisodeChapterStatus } from "@carlnotes/core/components/PodcastEpisodeChapterStatus"
import {
	toChapterInspectionFindingId,
	toPodcastEpisodeChapterSourceLink,
} from "@carlnotes/core/components/PodcastEpisodeChapters"
import { toClockLabel } from "@carlnotes/core/lib/labels"
import { toPodcastEpisodeChapterTableSummary } from "@carlnotes/core/lib/podcastEpisodeChaptersTableColumns"
import { togglePodcastEpisodeChapterPlayback } from "@carlnotes/core/stores/podcastEpisodePlayActions"
import { cn } from "@carlnotes/nightshift/classNames"
import { Pause, Play } from "lucide-react"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { HostFavicon } from "@/components/common/HostFavicon"
import { RepositoryHostIcon } from "@/components/inspection/inspectionFindingElements"
import { Popover, PopoverTrigger } from "@/components/primitives/popover"
import { TableCard } from "@/components/table/TableCard"
import { ScriptedTablePagination, usePagination } from "@/components/table/TablePagination"
import { TopicFindingSummary } from "@/components/topic/TopicFindingSummary"
import { PLAY_BUTTON_CLASS, PLAY_BUTTON_MUTED_CLASS } from "@/lib/styleClasses"
import { TABLE_CLASS, TABLE_HEAD_CLASS, TABLE_SCROLL_CLASS, TABLE_WIDE_FIRST_COLUMN_CLASS } from "@/lib/tableClasses"
import { usePlayerChapterPosition, usePodcastEpisodePlayer } from "@/stores/podcastEpisodePlayerStore"
import { ChapterInspectionFindingPopup, type ChapterTopicFeed, ChapterTopicFindingNote } from "./PodcastEpisodeChapters"
import { PodcastEpisodeVideoButton } from "./PodcastEpisodeVideoButton"

// a chapter's source link, in muted text
const CHAPTER_SOURCE_CLASS =
	"text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs hover:underline"

// the podcast episode, and what its chapters' topic finding notes read
type PodcastEpisodeChaptersTableProps = { podcastEpisode: PodcastEpisode; chapterTopicFeed: ChapterTopicFeed }

/**
 * A podcast episode's chapters as a table, over a row of totals. A row opens its topic finding's note, or the popup of
 * the Inspection Finding it narrates.
 */
export function PodcastEpisodeChaptersTable({ podcastEpisode, chapterTopicFeed }: PodcastEpisodeChaptersTableProps) {
	// the chapters, and the rows the table renders for the page shown
	const { chapters } = podcastEpisode
	const { renderedRows, pagination } = usePagination(chapters)

	// the position of the chapter that the player is at, if this podcast episode is the loaded one
	const { isPlaying, format } = usePodcastEpisodePlayer()
	const playerChapterPosition = usePlayerChapterPosition(podcastEpisode.id)

	// choose the columns and totals from the full episode so they stay stable across pages
	const { chapterCountLabel, durationLabel, sourceCountLabel, sourceColumnLabel, shouldShowInspectionFindingStatus } =
		toPodcastEpisodeChapterTableSummary(chapters)
	return (
		<TableCard>
			<div className={TABLE_SCROLL_CLASS}>
				<table className={cn(TABLE_CLASS, "min-w-2xl")}>
					{/* the column headings */}
					<thead className={TABLE_HEAD_CLASS}>
						<tr>
							<th className={cn(TABLE_WIDE_FIRST_COLUMN_CLASS, "py-2 pr-4 font-normal")}>Chapter</th>
							{shouldShowInspectionFindingStatus && <th className="py-2 pr-4 font-normal">Status</th>}
							<th className="py-2 pr-4 font-normal">Starts</th>
							<th className="py-2 pr-4 font-normal">Length</th>
							<th className="py-2 font-normal">{sourceColumnLabel}</th>
						</tr>
					</thead>
					{/* the page's chapters and the first NO_SCRIPT_ROW_LIMIT are in the html.
						with JavaScript, only the rows of the page shown stay visible */}
					<tbody>
						{renderedRows.map(({ row: chapter, className }) => (
							<PodcastEpisodeChapterRow
								key={chapter.position}
								shouldShowInspectionFindingStatus={shouldShowInspectionFindingStatus}
								chapter={chapter}
								className={className}
								topicFinding={chapterTopicFeed.topicFindings.find(
									(topicFinding) => topicFinding.findingId === chapter.findingId,
								)}
								isPlayerChapter={format === "audio" && chapter.position === playerChapterPosition}
								isChapterPlaying={format === "audio" && chapter.position === playerChapterPosition && isPlaying}
								onTogglePlayback={() => togglePodcastEpisodeChapterPlayback(podcastEpisode, chapter)}
								podcastEpisode={podcastEpisode}
								chapterTopicFeed={chapterTopicFeed}
							/>
						))}
					</tbody>
					{/* the totals row */}
					<tfoot>
						<tr className="text-muted-foreground">
							<td className="py-2 pr-4">{chapterCountLabel}</td>
							{shouldShowInspectionFindingStatus && <td />}
							<td className="py-2 pr-4" />
							<td className="py-2 pr-4 tabular-nums">{durationLabel}</td>
							<td className="py-2">{sourceCountLabel}</td>
						</tr>
					</tfoot>
				</table>
			</div>
			{/* the pagination, shown only with JavaScript */}
			<ScriptedTablePagination {...pagination} />
		</TableCard>
	)
}

// the podcast episode, a chapter, its topic finding if the topic still has the finding, and the player's state for the chapter.
// the call that plays or pauses the chapter, and what the finding's note needs
type PodcastEpisodeChapterRowProps = {
	podcastEpisode: PodcastEpisode
	chapterTopicFeed: ChapterTopicFeed
	chapter: PodcastEpisodeChapter
	topicFinding: TopicFinding | undefined
	shouldShowInspectionFindingStatus: boolean
	isPlayerChapter: boolean
	isChapterPlaying: boolean
	className?: string
	onTogglePlayback: () => void
}

// one chapter's row. a click on the row opens the note of the chapter's topic finding, or the popup of its Inspection
// Finding. a chapter with neither shows its source's favicon and host
function PodcastEpisodeChapterRow({
	chapter,
	topicFinding,
	shouldShowInspectionFindingStatus,
	isPlayerChapter,
	isChapterPlaying,
	className,
	onTogglePlayback,
	podcastEpisode,
	chapterTopicFeed,
}: PodcastEpisodeChapterRowProps) {
	// whether the finding's note is open, and the cells that every chapter's row has
	const [isNoteOpen, setIsNoteOpen] = useState(false)
	const chapterCells = (
		<>
			<td className={cn(TABLE_WIDE_FIRST_COLUMN_CLASS, "py-2 pr-4 font-semibold")}>
				<div className="flex items-center gap-3">
					{podcastEpisode.video && (
						<PodcastEpisodeVideoButton
							podcastEpisode={podcastEpisode}
							label={`Play film from chapter ${chapter.position + 1}`}
							surface="chapter"
							size="chapter"
							startSeconds={chapter.startSeconds}
						/>
					)}
					{/* the play button, in the primary color on the player's chapter. the button keeps its click from the row */}
					<button
						type="button"
						aria-label={`${isChapterPlaying ? "Pause" : "Play"} chapter ${chapter.position + 1}`}
						onClick={(event) => {
							event.stopPropagation()
							onTogglePlayback()
						}}
						className={cn(PLAY_BUTTON_CLASS, "size-11 sm:size-9", !isPlayerChapter && PLAY_BUTTON_MUTED_CLASS)}
					>
						{isChapterPlaying ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
					</button>
					{chapter.title}
				</div>
			</td>
			{shouldShowInspectionFindingStatus && (
				<td className="text-muted-foreground whitespace-nowrap py-2 pr-4">
					<PodcastEpisodeChapterStatus topicId={chapterTopicFeed.topic.id} chapter={chapter} />
				</td>
			)}
			{/* the chapter's start and length */}
			<td className="text-muted-foreground py-2 pr-4 tabular-nums">{toClockLabel(chapter.startSeconds)}</td>
			<td className="text-muted-foreground py-2 pr-4 tabular-nums">
				{toClockLabel(chapter.endSeconds - chapter.startSeconds)}
			</td>
		</>
	)

	// an inspection chapter's finding opens its popup from the row, or from its file and lines for a keyboard
	const inspectionFindingId = toChapterInspectionFindingId(chapter, chapterTopicFeed)
	const sourceLink = toPodcastEpisodeChapterSourceLink(chapter)
	if (inspectionFindingId) {
		return (
			<Popover open={isNoteOpen} onOpenChange={setIsNoteOpen}>
				{/* the row is a pointer shortcut to the popup */}
				<tr onClick={() => setIsNoteOpen(true)} className={cn("group cursor-pointer border-b", className)}>
					{chapterCells}
					<td className="relative py-2">
						<PopoverTrigger asChild>
							<button type="button" className={CHAPTER_SOURCE_CLASS}>
								<RepositoryHostIcon host="github.com" />
								{sourceLink?.label ?? chapter.title}
							</button>
						</PopoverTrigger>
						<ChapterInspectionFindingPopup
							podcastEpisode={podcastEpisode}
							chapter={chapter}
							inspectionFindingId={inspectionFindingId}
							isPopupOpen={isNoteOpen}
							chapterTopicFeed={chapterTopicFeed}
						/>
					</td>
				</tr>
			</Popover>
		)
	}

	// a chapter with no topic finding links to its source: a Scan chapter's host, or nothing for a chapter that names no
	// source
	if (!topicFinding) {
		return (
			<tr className={cn("border-b", className)}>
				{chapterCells}
				<td className="py-2">
					{sourceLink && (
						<AnchorLink href={sourceLink.url} isUserContent className={CHAPTER_SOURCE_CLASS}>
							<HostFavicon faviconPath={chapter.faviconPath} />
							{sourceLink.label}
						</AnchorLink>
					)}
				</td>
			</tr>
		)
	}
	return (
		<Popover open={isNoteOpen} onOpenChange={setIsNoteOpen}>
			{/* the row is a pointer shortcut to the note. a keyboard user opens the note from the finding's title */}
			<tr onClick={() => setIsNoteOpen(true)} className={cn("group cursor-pointer border-b", className)}>
				{chapterCells}
				{/* the topic finding's summary. the cell takes half the table and truncates the title */}
				<td className="relative w-1/2 max-w-0 py-2">
					<TopicFindingSummary resource={topicFinding} />
					{/* the topic finding's note */}
					<ChapterTopicFindingNote
						podcastEpisode={podcastEpisode}
						topicFinding={topicFinding}
						isNoteOpen={isNoteOpen}
						chapterTopicFeed={chapterTopicFeed}
					/>
				</td>
			</tr>
		</Popover>
	)
}
