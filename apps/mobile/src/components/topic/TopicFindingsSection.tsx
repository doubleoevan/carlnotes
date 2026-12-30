import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { TopicDetails } from "@carlnotes/contracts/topics"
import type { TopicFeedState } from "@carlnotes/core/hooks/useTopicFeedState"
import { EMPTY_FILTERED_FINDINGS, EMPTY_TOPIC_FINDINGS } from "@carlnotes/core/lib/topicFeedLabels"
import { useMemo, useState } from "react"
import { View } from "react-native"
import { Text } from "@/components/primitives/text"
import { toTopicFindingRows } from "@/topicFeedRows"
import { MoreButton } from "./MoreButton"
import { TopicFindingList, TopicFindingListCard } from "./TopicFindingList"

// a Topic screen expands its selected findings in place
export type TopicFindingsSectionProps = {
	topic: TopicDetails
	findings: TopicFinding[]
	state: Pick<TopicFeedState, "handlers" | "pendingChanges" | "isReheating">
}

/**
 * Shows the Topic's finding card, expansion controls, and the web's empty-state copy.
 */
export function TopicFindingsSection({ topic, findings, state }: TopicFindingsSectionProps) {
	// retain five-row previews until this topic is expanded
	const [isExpanded, setIsExpanded] = useState(false)
	const findingRows = useMemo(
		() => toTopicFindingRows(isExpanded ? findings : findings.slice(0, 5)),
		[findings, isExpanded],
	)
	return (
		<View className="-mx-4">
			{findingRows.length > 0 ? (
				<TopicFindingList topic={topic} findingRows={findingRows} state={state} />
			) : (
				<TopicFindingListCard>
					<Text className="py-2 text-sm text-muted-foreground">
						{topic.findings.length > 0 ? EMPTY_FILTERED_FINDINGS : EMPTY_TOPIC_FINDINGS}
					</Text>
				</TopicFindingListCard>
			)}
			{findings.length > 5 ? (
				// the toggle starts at the card's left edge, inside the card's margin
				<MoreButton
					isExpanded={isExpanded}
					moreCount={findings.length - 5}
					onToggle={() => setIsExpanded(!isExpanded)}
					className="ml-4"
				/>
			) : null}
		</View>
	)
}
