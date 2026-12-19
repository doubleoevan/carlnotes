import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ReactNode } from "react"
import type { RenderFixPrompt } from "./InspectionFindingInfo"
import type { InspectionFindingsListElements } from "./InspectionFindingsList"
import { InspectionReadmeBadge, type InspectionReadmeBadgeElements } from "./InspectionReadmeBadge"
import type { InspectionReportCardProps } from "./InspectionReportCard"
import { InspectionRepositoryActions, type InspectionRepositoryActionsElements } from "./InspectionRepositoryActions"
import { type InspectionFeedTopic, InspectionTopicFindings } from "./InspectionTopicFindings"

// the fields of the page read that the section reads
type InspectionTopic = InspectionFeedTopic & Pick<TopicResponse, "canEdit" | "inspectionRepository" | "visibility">

// each app's elements for the actions and the findings list
export type InspectionTopicSectionElements = {
	readmeBadge: InspectionReadmeBadgeElements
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
			<InspectionTopicFindings
				topic={topic}
				page={{
					reloadKey,
					renderReadmeBadge: (reportCard) => {
						// show pending for an empty report and request the image for unread or provisional grades
						const score = reportCard === null ? null : reportCard?.score
						const isInspectionScoreProvisional = reportCard && inspectionRepository?.inspectionStatus !== "succeeded"
						return (
							<InspectionReadmeBadge
								topic={topic}
								elements={elements.readmeBadge}
								score={isInspectionScoreProvisional ? undefined : score}
								gradedAt={reportCard?.gradedAt}
								partialOpenCount={reportCard?.isPartial ? reportCard.openCount : undefined}
							/>
						)
					},
					repositoryActions: isPaused ? repositoryActions : null,
				}}
				renderChapterPill={renderChapterPill}
				renderFixPrompt={renderFixPrompt}
				renderReportButton={renderReportButton}
				elements={elements.findingsList}
			/>
		</>
	)
}
