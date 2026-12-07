import { INSPECTION_FINDINGS_FEED_PAGE_SIZE } from "@carlnotes/contracts/inspections"
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import type { TopicDetails } from "@carlnotes/contracts/topics"
import type { ReactNode } from "react"
import { useInspectionFindings } from "../hooks/useInspectionFindings"
import type { RenderFixPrompt } from "./InspectionFindingInfo"
import {
	InspectionFindingsList,
	type InspectionFindingsListElements,
	type RenderFixPromptExport,
} from "./InspectionFindingsList"

/**
 * An inspection Topic's findings in its row on the Topics page, in place of the Topic findings: the list its page shows,
 * with the counts, the status menu, and five issues per page. A row's popup offers what the Topic's page offers. The findings
 * read says whether the reader may read Fix Prompts and update findings, so the topics feed reads no permission, and the
 * app's Fix Prompt loads once its popup opens, as the export does once its dialog opens.
 */
export function InspectionTopicFindings({
	topic,
	renderChapterPill,
	renderFixPrompt,
	renderFixPromptExport,
	elements,
}: {
	topic: Pick<TopicDetails, "id" | "inspectionKind" | "canRate" | "latestPodcastEpisode">
	renderChapterPill?: (podcastEpisode: PodcastEpisode, chapter: PodcastEpisodeChapter) => ReactNode
	renderFixPrompt?: RenderFixPrompt
	renderFixPromptExport?: RenderFixPromptExport
	elements: InspectionFindingsListElements
}) {
	// Read the inspection findings when the Topic approaches the viewport.
	const findingsState = useInspectionFindings({
		topicId: topic.id,
		reloadKey: "",
		pageSize: INSPECTION_FINDINGS_FEED_PAGE_SIZE,
	})
	return (
		<InspectionFindingsList
			findingsState={findingsState}
			inspectionKind={topic.inspectionKind}
			canRate={topic.canRate}
			canReadFixPrompts={findingsState.canReadFixPrompts}
			canUpdateInspectionFindings={findingsState.canUpdateInspectionFindings}
			podcastEpisode={topic.latestPodcastEpisode}
			renderChapterPill={renderChapterPill}
			renderFixPrompt={renderFixPrompt}
			renderFixPromptExport={renderFixPromptExport}
			elements={elements}
		/>
	)
}
