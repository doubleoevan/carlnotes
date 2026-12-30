import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toTopicInfoTitle } from "@carlnotes/core/lib/inspectionTopicPage"
import { INFO_CARD_CLASS } from "@/lib/styleClasses"
import { CollapsibleSection } from "./CollapsibleSection"
import { TopicInfo } from "./TopicInfo"

/**
 * Show the Topic or Skill details under the same title as the popup.
 */
export function TopicInfoCard({ topic, onMakeTopicPublic }: { topic: TopicResponse; onMakeTopicPublic?: () => void }) {
	return (
		<CollapsibleSection value="roast" title={toTopicInfoTitle(topic)} className="min-w-0" hasStackedClosedDivider>
			<div className={INFO_CARD_CLASS}>
				<TopicInfo topic={topic} isCard onMakeTopicPublic={onMakeTopicPublic} />
			</div>
		</CollapsibleSection>
	)
}
