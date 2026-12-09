import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ReactNode } from "react"
import type { TableColumn } from "../components/DataTable"
import { toClockLabel } from "./labels"

/**
 * Defines chapter table columns and full-episode totals for both platform tables.
 */
export function toPodcastEpisodeChaptersTableColumns({
	chapters,
	renderTitle,
	renderInspectionFindingStatus,
	renderChapterSource,
	renderText,
}: {
	chapters: PodcastEpisodeChapter[]
	renderTitle: (chapter: PodcastEpisodeChapter) => ReactNode
	renderInspectionFindingStatus: (chapter: PodcastEpisodeChapter) => ReactNode
	renderChapterSource: (chapter: PodcastEpisodeChapter) => ReactNode
	renderText: (text: string) => ReactNode
}): TableColumn<PodcastEpisodeChapter>[] {
	// total the complete episode independently of the currently displayed page
	const { durationLabel, sourceCountLabel, chapterCountLabel, sourceColumnLabel, shouldShowInspectionFindingStatus } =
		toPodcastEpisodeChapterTableSummary(chapters)
	return [
		{
			key: "chapter",
			label: "Chapter",
			width: 260,
			isSortable: false,
			render: renderTitle,
			footer: renderText(chapterCountLabel),
		},
		...(shouldShowInspectionFindingStatus
			? [
					{
						key: "status",
						label: "Status",
						width: 110,
						isSortable: false,
						render: renderInspectionFindingStatus,
					},
				]
			: []),
		{
			key: "starts",
			label: "Starts",
			width: 85,
			isSortable: false,
			render: (chapter) => renderText(toClockLabel(chapter.startSeconds)),
		},
		{
			key: "length",
			label: "Length",
			width: 85,
			isSortable: false,
			render: (chapter) => renderText(toClockLabel(chapter.endSeconds - chapter.startSeconds)),
			footer: renderText(durationLabel),
		},
		{
			key: "finding",
			label: sourceColumnLabel,
			width: 320,
			isSortable: false,
			render: renderChapterSource,
			footer: renderText(sourceCountLabel),
		},
	]
}

/**
 * Keeps the same columns and totals across every page of the episode.
 */
export function toPodcastEpisodeChapterTableSummary(chapters: PodcastEpisodeChapter[]): {
	chapterCountLabel: string
	durationLabel: string
	sourceCountLabel: string
	sourceColumnLabel: string
	shouldShowInspectionFindingStatus: boolean
} {
	// sum chapter lengths before formatting the table footer
	const durationSeconds = chapters.reduce((sum, chapter) => sum + chapter.endSeconds - chapter.startSeconds, 0)
	const chapterCountLabel = toCountLabel(chapters.length, "chapter")
	const durationLabel = toClockLabel(durationSeconds)

	// an overview has a null Inspection Finding ID. ordinary podcast chapters omit the field
	const isInspectionPodcastEpisode = chapters.some((chapter) => chapter.inspectionFindingId !== undefined)
	if (isInspectionPodcastEpisode) {
		const inspectionFindingChapterCount = chapters.filter((chapter) => chapter.inspectionFindingId).length
		return {
			chapterCountLabel,
			durationLabel,
			sourceColumnLabel: "Issue",
			shouldShowInspectionFindingStatus: inspectionFindingChapterCount > 0,
			sourceCountLabel: toCountLabel(inspectionFindingChapterCount, "issue"),
		}
	}

	// a Scan's podcast episode counts the distinct hosts of its sources
	const sourceCount = new Set(chapters.map((chapter) => toHostWithoutWww(chapter.sourceUrl))).size
	return {
		chapterCountLabel,
		durationLabel,
		sourceColumnLabel: "Topic Finding",
		shouldShowInspectionFindingStatus: false,
		sourceCountLabel: toCountLabel(sourceCount, "source"),
	}
}
