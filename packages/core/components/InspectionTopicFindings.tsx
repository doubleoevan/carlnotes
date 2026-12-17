import { INSPECTION_FINDINGS_FEED_PAGE_SIZE } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ReactNode } from "react"
import { useInspectionFindings } from "../hooks/useInspectionFindings"
import { useInspectionReportCard } from "../hooks/useInspectionReportCard"
import type { RenderFixPrompt } from "./InspectionFindingInfo"
import { InspectionFindingsList, type InspectionFindingsListElements } from "./InspectionFindingsList"
import type { InspectionReportCardProps } from "./InspectionReportCard"

// Both platform adapters need the report title and the current episode alongside the findings.
export type InspectionFeedTopic = Pick<
	TopicResponse,
	"id" | "name" | "inspectionKind" | "canRate" | "latestPodcastEpisode" | "lastScanAt"
>

/**
 * Both inspection views share the report, subject links and issue list. Feed rows load five issues at a time.
 */
export function InspectionTopicFindings({
	topic,
	renderChapterPill,
	renderFixPrompt,
	renderReportButton,
	page,
	elements,
}: {
	topic: InspectionFeedTopic
	renderChapterPill?: (podcastEpisode: PodcastEpisode, chapter: PodcastEpisodeChapter) => ReactNode
	renderFixPrompt?: RenderFixPrompt
	renderReportButton?: (reportCardProps: InspectionReportCardProps) => ReactNode
	page?: {
		reloadKey: string
		renderReadmeBadge: (reportCard: InspectionReportCard | null | undefined) => ReactNode
		repositoryActions: ReactNode
	}
	elements: InspectionFindingsListElements
}) {
	// Refresh both reads together when an inspection finishes.
	const reloadKey = page?.reloadKey ?? topic.lastScanAt ?? ""
	const report = useInspectionReportCard({ topicId: topic.id, reloadKey })
	const findingsState = useInspectionFindings({
		topicId: topic.id,
		reloadKey,
		pageSize: page ? undefined : INSPECTION_FINDINGS_FEED_PAGE_SIZE,
	})
	return (
		<InspectionFindingsList
			findingsState={findingsState}
			titleAside={page?.renderReadmeBadge(report?.reportCard)}
			inspectionKind={topic.inspectionKind}
			canRate={topic.canRate}
			canReadFixPrompts={findingsState.canReadFixPrompts}
			canUpdateInspectionFindings={findingsState.canUpdateInspectionFindings}
			podcastEpisode={topic.latestPodcastEpisode}
			renderChapterPill={renderChapterPill}
			renderFixPrompt={renderFixPrompt}
			reportButton={
				(report?.coverage ||
					report?.reportCard ||
					!!report?.packageCoverageGaps?.length ||
					page?.repositoryActions ||
					findingsState.isPackageCoverageIncomplete) &&
				renderReportButton?.({
					reportCard: report?.reportCard ?? null,
					coverage: report?.coverage,
					repositoryActions: page?.repositoryActions,
					isPackageCoverageIncomplete: report?.isPackageCoverageIncomplete ?? findingsState.isPackageCoverageIncomplete,
					packageCoverageGaps: report?.packageCoverageGaps,
					canFixAll: report?.canFixAll ?? false,
					onOpenSubject: findingsState.showSubject,
				})
			}
			elements={elements}
		/>
	)
}
