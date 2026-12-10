import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ReactNode } from "react"
import { useInspectionFindings } from "../hooks/useInspectionFindings"
import { useInspectionReportCard } from "../hooks/useInspectionReportCard"
import type { RenderFixPrompt } from "./InspectionFindingInfo"
import { InspectionFindingsList, type InspectionFindingsListElements } from "./InspectionFindingsList"
import type { InspectionReportCardProps } from "./InspectionReportCard"
import { InspectionRepositoryActions, type InspectionRepositoryActionsElements } from "./InspectionRepositoryActions"

// the fields of the page read that the section reads
type InspectionTopic = Pick<
	TopicResponse,
	| "id"
	| "canEdit"
	| "canRate"
	| "inspectionKind"
	| "inspectionRepository"
	| "canReadFixPrompts"
	| "canUpdateInspectionFindings"
	| "latestPodcastEpisode"
>

// each app's elements for the actions and the findings list
export type InspectionTopicSectionElements = {
	repositoryActions: InspectionRepositoryActionsElements
	findingsList: InspectionFindingsListElements
}

/**
 * Shows Issues below the podcast. Report holds the scores and repository recheck.
 * A new commit or inspection status refreshes the first page.
 */
export function InspectionTopicSection({
	topic,
	onReloadTopicPage,
	renderChapterPill,
	renderFixPrompt,
	renderReportButton,
	elements,
}: {
	topic: InspectionTopic
	onReloadTopicPage: () => void | Promise<void>
	renderChapterPill?: (podcastEpisode: PodcastEpisode, chapter: PodcastEpisodeChapter) => ReactNode
	renderFixPrompt?: RenderFixPrompt
	renderReportButton?: (reportCardProps: InspectionReportCardProps) => ReactNode
	elements: InspectionTopicSectionElements
}) {
	// the findings and the report card, read again once a new commit or status reaches the page
	const { inspectionRepository } = topic
	const reloadKey = `${inspectionRepository?.commitSha ?? ""}:${inspectionRepository?.inspectionStatus ?? ""}`
	const findingsState = useInspectionFindings({ topicId: topic.id, reloadKey })
	const reportCardResponse = useInspectionReportCard({ topicId: topic.id, reloadKey })

	// Keep repository rechecks beside the report. A failed first run still needs an explanation on the page.
	const repositoryActions = inspectionRepository && (
		<InspectionRepositoryActions
			topic={{ ...topic, inspectionRepository }}
			onReloadTopicPage={onReloadTopicPage}
			elements={elements.repositoryActions}
		/>
	)
	const isPaused = !!inspectionRepository?.pauseReason
	return (
		<>
			{!isPaused && repositoryActions}
			<InspectionFindingsList
				findingsState={findingsState}
				inspectionKind={topic.inspectionKind}
				canRate={topic.canRate}
				canReadFixPrompts={topic.canReadFixPrompts ?? false}
				canUpdateInspectionFindings={topic.canUpdateInspectionFindings ?? false}
				podcastEpisode={topic.latestPodcastEpisode}
				renderChapterPill={renderChapterPill}
				renderFixPrompt={renderFixPrompt}
				reportButton={
					(reportCardResponse?.reportCard || isPaused || findingsState.isPackageCoverageIncomplete) &&
					renderReportButton?.({
						reportCard: reportCardResponse?.reportCard ?? null,
						repositoryActions: isPaused ? repositoryActions : null,
						isPackageCoverageIncomplete: findingsState.isPackageCoverageIncomplete,
						canFixAll: reportCardResponse?.canFixAll ?? false,
						onOpenSubject: findingsState.showSubject,
					})
				}
				elements={elements.findingsList}
			/>
		</>
	)
}
