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
 * An inspection Topic's pause and failure lines with Check again, and its findings list, under its podcast in place of
 * the Findings feed. The list reads its first page again once a new commit or status reaches the page. The app gives
 * the pills of the latest podcast episode's chapter that narrates a finding through renderChapterPill, the Fix Prompt
 * in a finding's popup through renderFixPrompt, the Inspection report button in the list's top right corner through
 * renderReportButton once the Topic has a report card. The
 * list shows no export, because the report card's Fix all exports. A subject the report card opens shows alone in the
 * list.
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
	return (
		<>
			{/* the pause and failure lines with Check again */}
			{inspectionRepository && (
				<InspectionRepositoryActions
					topic={{ ...topic, inspectionRepository }}
					onReloadTopicPage={onReloadTopicPage}
					elements={elements.repositoryActions}
				/>
			)}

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
					reportCardResponse?.reportCard &&
					renderReportButton?.({
						reportCard: reportCardResponse.reportCard,
						canFixAll: reportCardResponse.canFixAll,
						onOpenSubject: findingsState.showSubject,
					})
				}
				elements={elements.findingsList}
			/>
		</>
	)
}
