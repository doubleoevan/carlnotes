// the web's popup of an Inspection Finding that a podcast chapter narrates, in the popover the chapter's row anchors
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { InspectionFindingPopup as SharedInspectionFindingPopup } from "@carlnotes/core/components/InspectionFindingPopup"
import type { ChapterTopicFeed } from "@carlnotes/core/components/PodcastEpisodeChapters"
import { toInspectionIssueHeading } from "@carlnotes/core/lib/inspectionTopicPage"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { PodcastEpisodeChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { FixPromptPanel } from "./FixPromptDialog"
import { INSPECTION_FINDING_INFO_ELEMENTS, InspectionFindingPopoverContent } from "./inspectionFindingElements"

// the popup's elements, with steeping while the finding loads
const ELEMENTS = {
	...INSPECTION_FINDING_INFO_ELEMENTS,
	Loading: () => <CoffeeLoading className="min-h-24 text-base" />,
}

/**
 * The popup of the Inspection Finding a podcast chapter narrates: the same popup its row in the findings list opens,
 * with the chapter's pills.
 */
export function InspectionFindingPopup({
	topic,
	inspectionFindingId,
	isRatable,
	podcastEpisode,
	chapter,
}: {
	topic: ChapterTopicFeed["topic"]
	inspectionFindingId: string
	isRatable: boolean
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
}) {
	return (
		<InspectionFindingPopoverContent heading={toInspectionIssueHeading(topic.inspectionKind)}>
			<SharedInspectionFindingPopup
				topicId={topic.id}
				inspectionFindingId={inspectionFindingId}
				canRate={isRatable}
				canReadFixPrompts={topic.canReadFixPrompts ?? false}
				canUpdateInspectionFindings={topic.canUpdateInspectionFindings ?? false}
				chapterPill={
					<PodcastEpisodeChapterPill podcastEpisode={podcastEpisode} chapter={chapter} className="shrink-0" />
				}
				renderFixPrompt={(finding, findingActions) => (
					<FixPromptPanel topicId={topic.id} inspectionFindingId={finding.id} findingActions={findingActions} />
				)}
				elements={ELEMENTS}
			/>
		</InspectionFindingPopoverContent>
	)
}
