import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toFileName } from "@carlnotes/contracts/inspectionFindings"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { isInspectionTopic, type TopicKindFields } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ComponentType, ReactNode } from "react"
import { ChapterInspectionFindingsReadContext, useChapterInspectionFindingsRead } from "../hooks/useInspectionFinding"
import type { TopicFeedHandlers } from "../hooks/useTopicFindingActions"
import { toInspectionFindingLocation } from "../lib/inspectionTopicPage"
import { toClockLabel } from "../lib/labels"

export const SHOWN_CHAPTER_COUNT = 3
export type PodcastEpisodeChapterRowProps<T> = {
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	isPlayerChapter: boolean
	isHiddenUntilExpanded: boolean
	isLastVisible: boolean
	chapterTopicFeed: T
}
export type PodcastEpisodeChaptersProps<T> = {
	podcastEpisode: PodcastEpisode
	playerChapterIndex: number | null
	isExpanded: boolean
	chapterTopicFeed: T
}

/**
 * Composes chapter rows with shared expansion, stable identity, and current-chapter selection. Rows that read the
 * Inspection Findings their chapters narrate read them in one request for the shown chapters.
 */
export function PodcastEpisodeChapters<T>({
	podcastEpisode,
	playerChapterIndex,
	isExpanded,
	chapterTopicFeed,
	inspectionTopicId,
	List,
	Row,
}: PodcastEpisodeChaptersProps<T> & {
	// the inspection Topic whose findings the rows read, if they read them
	inspectionTopicId?: string
	List: ComponentType<{ children: ReactNode }>
	Row: ComponentType<PodcastEpisodeChapterRowProps<T>>
}) {
	// the findings the shown chapters narrate, read in one request that holds each row's own read
	const shownChapters = isExpanded ? podcastEpisode.chapters : podcastEpisode.chapters.slice(0, SHOWN_CHAPTER_COUNT)
	const inspectionFindingIds = shownChapters.flatMap((chapter) =>
		chapter.inspectionFindingId ? [chapter.inspectionFindingId] : [],
	)
	const isHeldByChapterRead = useChapterInspectionFindingsRead({ topicId: inspectionTopicId, inspectionFindingIds })
	return (
		<ChapterInspectionFindingsReadContext.Provider value={isHeldByChapterRead}>
			<List>
				{podcastEpisode.chapters.map((chapter, index) => (
					<Row
						key={`${podcastEpisode.id}-${chapter.position}`}
						podcastEpisode={podcastEpisode}
						chapter={chapter}
						isPlayerChapter={index === playerChapterIndex}
						isHiddenUntilExpanded={index >= SHOWN_CHAPTER_COUNT && !isExpanded}
						isLastVisible={
							index ===
							(isExpanded
								? podcastEpisode.chapters.length
								: Math.min(SHOWN_CHAPTER_COUNT, podcastEpisode.chapters.length)) -
								1
						}
						chapterTopicFeed={chapterTopicFeed}
					/>
				))}
			</List>
		</ChapterInspectionFindingsReadContext.Provider>
	)
}

/**
 * Returns whether a chapter takes its own rating: a Scan's chapter whose finding was filtered out. An inspection
 * podcast episode's chapter never does.
 */
export function isPodcastEpisodeChapterRatable(chapter: PodcastEpisodeChapter): boolean {
	return chapter.findingId === null && chapter.inspectionFindingId === undefined
}

/**
 * Formats the chapter's source and bounded playback times identically in both apps: a finding chapter's file name, or
 * another chapter's source host. A chapter with no source, an inspection chapter that names no lines, shows its times
 * alone.
 */
export function toPodcastEpisodeChapterSourceLabel(chapter: PodcastEpisodeChapter): string {
	const timesLabel = toPodcastEpisodeChapterTimesLabel(chapter)
	const chapterLines = toPodcastEpisodeChapterLines(chapter)
	const sourceName = chapterLines ? toFileName(chapterLines.filePath) : toHostWithoutWww(chapter.sourceUrl)
	return chapter.sourceUrl ? `${sourceName} · ${timesLabel}` : timesLabel
}

/**
 * Formats the chapter's bounded playback times, as "1:20 to 3:40".
 */
export function toPodcastEpisodeChapterTimesLabel(chapter: PodcastEpisodeChapter): string {
	return `${toClockLabel(chapter.startSeconds)} to ${toClockLabel(chapter.endSeconds)}`
}

// a GitHub permalink of a run of lines: the file's encoded path after the commit, and its first and last line
const GITHUB_LINES_PERMALINK_PATTERN = /^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\/([^#]+)#L(\d+)(?:-L(\d+))?$/

// a chapter's link and its label: a finding chapter's code still's lines with the file and lines, or a source's host
export type PodcastEpisodeChapterLink = { url: string; label: string }

/**
 * Returns a finding chapter's GitHub permalink of the code still's shown lines at the pinned commit, labelled as the
 * findings list labels a location, or null for any other chapter.
 */
export function toPodcastEpisodeChapterPermalink(
	chapter: Pick<PodcastEpisodeChapter, "sourceUrl" | "inspectionFindingId">,
): PodcastEpisodeChapterLink | null {
	const chapterLines = toPodcastEpisodeChapterLines(chapter)
	return chapterLines && { url: chapter.sourceUrl, label: toInspectionFindingLocation(chapterLines) }
}

// a finding chapter's file path, with each segment decoded, and its first and last line from its GitHub permalink, or
// null for any other chapter
function toPodcastEpisodeChapterLines(
	chapter: Pick<PodcastEpisodeChapter, "sourceUrl" | "inspectionFindingId">,
): { filePath: string; startLine: number; endLine: number } | null {
	// only a finding chapter's url names its lines
	const permalinkMatch = chapter.inspectionFindingId ? GITHUB_LINES_PERMALINK_PATTERN.exec(chapter.sourceUrl) : null
	if (!permalinkMatch) {
		return null
	}
	const [, encodedPath = "", startLine = "", endLine = startLine] = permalinkMatch
	const filePath = encodedPath.split("/").map(decodeURIComponent).join("/")
	return { filePath, startLine: Number(startLine), endLine: Number(endLine) }
}

/**
 * Returns the link a chapter's source shows in the chapters table: a finding chapter's file and lines, a Scan chapter's
 * source by its host, or null for an inspection chapter that names no lines, whose source url is empty.
 */
export function toPodcastEpisodeChapterSourceLink(
	chapter: Pick<PodcastEpisodeChapter, "sourceUrl" | "inspectionFindingId">,
): PodcastEpisodeChapterLink | null {
	if (!chapter.sourceUrl) {
		return null
	}
	return (
		toPodcastEpisodeChapterPermalink(chapter) ?? { url: chapter.sourceUrl, label: toHostWithoutWww(chapter.sourceUrl) }
	)
}

/**
 * Returns the Inspection Finding a chapter narrates, if the chapter is an inspection Topic's.
 */
export function toChapterInspectionFindingId(
	chapter: Pick<PodcastEpisodeChapter, "inspectionFindingId">,
	chapterTopicFeed: Pick<ChapterTopicFeed, "topic">,
): string | undefined {
	return isInspectionTopic(chapterTopicFeed.topic) ? (chapter.inspectionFindingId ?? undefined) : undefined
}

export type ChapterTopicFeed = {
	topicFindings: TopicFinding[]
	// the topic, with the team or owner and the image that a chapter's finding note shows if the caller has them
	// a finding chapter's popup reads the Topic's kind and what the reader may do with an inspection Topic's findings
	topic: Pick<TopicResponse, "id" | "name" | "prompt" | "visibility"> &
		Partial<
			Pick<
				TopicResponse,
				"owner" | "teamLink" | "image" | "canReadFixPrompts" | "canUpdateInspectionFindings" | keyof TopicKindFields
			>
		>
	isRatable: boolean
	isBookmarkable: boolean
	topicFeedHandlers: TopicFeedHandlers
}
