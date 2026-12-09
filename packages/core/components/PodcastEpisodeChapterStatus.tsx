// show the same Inspection Finding status in the chapter list, table and video
import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { useInspectionFinding } from "../hooks/useInspectionFinding"
import { toInspectionFindingStatusLabel } from "../lib/inspectionFindingFilters"

type PodcastEpisodeChapterStatusProps = {
	topicId: string
	chapter: PodcastEpisodeChapter
	shouldAppendSeparator?: boolean
}

export function PodcastEpisodeChapterStatus({
	topicId,
	chapter,
	shouldAppendSeparator = false,
}: PodcastEpisodeChapterStatusProps) {
	if (!chapter.inspectionFindingId) {
		return null
	}
	return (
		<LinkedInspectionFindingStatus
			topicId={topicId}
			inspectionFindingId={chapter.inspectionFindingId}
			inspectionFindingStatus={chapter.inspectionFindingStatus}
			shouldAppendSeparator={shouldAppendSeparator}
		/>
	)
}

function LinkedInspectionFindingStatus({
	topicId,
	inspectionFindingId,
	inspectionFindingStatus,
	shouldAppendSeparator,
}: {
	shouldAppendSeparator: boolean
	topicId: string
	inspectionFindingId: string
	inspectionFindingStatus: PodcastEpisodeChapter["inspectionFindingStatus"]
}) {
	// follow edits from the popup or list without requesting each Inspection Finding separately
	const { data: inspectionFinding } = useInspectionFinding({ topicId, inspectionFindingId, isEnabled: false })
	const currentInspectionFindingStatus = inspectionFinding?.status ?? inspectionFindingStatus
	if (!currentInspectionFindingStatus) {
		return null
	}

	// in compact rows the source follows the status on the same line
	const statusLabel = toInspectionFindingStatusLabel(currentInspectionFindingStatus)
	return shouldAppendSeparator ? `${statusLabel} · ` : statusLabel
}
