// the app's popup of an Inspection Finding that a podcast chapter narrates, in a sheet in place of the web's popover
import type { PodcastEpisode, PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { InspectionFindingPopup as SharedInspectionFindingPopup } from "@carlnotes/core/components/InspectionFindingPopup"
import type { ChapterTopicFeed } from "@carlnotes/core/components/PodcastEpisodeChapters"
import { toInspectionIssueHeading } from "@carlnotes/core/lib/inspectionTopicPage"
import type { ComponentRef, RefObject } from "react"
import type { View } from "react-native"
import { CoffeeLoading } from "@/components/branding/CoffeeLoading"
import { PodcastEpisodeChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { FixPromptPanel } from "./FixPromptDialog"
import { INSPECTION_FINDING_INFO_ELEMENTS, InspectionFindingSheet } from "./inspectionFindingElements"

// the popup's elements, with steeping while the finding loads
const ELEMENTS = {
	...INSPECTION_FINDING_INFO_ELEMENTS,
	Loading: () => <CoffeeLoading className="min-h-24" />,
}

/**
 * The popup of the Inspection Finding a podcast chapter narrates: the same popup its row in the findings list opens,
 * with the chapter's pills. Closing the sheet returns focus to the trigger, if given one.
 */
export function InspectionFindingPopup({
	topic,
	inspectionFindingId,
	isRatable,
	podcastEpisode,
	chapter,
	triggerRef,
	onClose,
}: {
	topic: ChapterTopicFeed["topic"]
	inspectionFindingId: string
	isRatable: boolean
	podcastEpisode: PodcastEpisode
	chapter: PodcastEpisodeChapter
	triggerRef?: RefObject<ComponentRef<typeof View> | null>
	onClose: () => void
}) {
	return (
		<InspectionFindingSheet
			heading={toInspectionIssueHeading(topic.inspectionKind)}
			triggerRef={triggerRef}
			onClose={onClose}
		>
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
		</InspectionFindingSheet>
	)
}
