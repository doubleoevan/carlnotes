import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicFeedResponse, TopicSectionKey } from "@carlnotes/contracts/topics"
import type { TopicFeedState } from "@carlnotes/core/hooks/useTopicFeedState"
import { TOPICS_PAGE_SECTION_TITLES } from "@carlnotes/core/lib/topicFeedLabels"
import { FlashList } from "@shopify/flash-list"
import { type ReactElement, useMemo, useState } from "react"
import { AccordionSection } from "@/components/common/AccordionSection"
import { Pagination } from "@/components/common/Pagination"
import { InspectionTopicFindings } from "@/components/inspection/InspectionTopicSection"
import { Footer } from "@/components/layout/Footer"
import { EmptyListCard } from "@/components/table/TableCard"
import { type TopicFeedRow, toInitialTopicSection, toTopicFeedRows } from "@/topicFeedRows"
import { MoreButton } from "./MoreButton"
import { NewTopicEmptyCard } from "./NewTopicEmptyCard"
import { Topic } from "./Topic"
import { TopicFindingList } from "./TopicFindingList"

// the loaded feed resets its open section only after a successful reheat. listHeader scrolls above the first section
export type TopicFeedProps = {
	topicFeed: TopicFeedResponse
	state: Pick<TopicFeedState, "handlers" | "pendingChanges" | "isReheating" | "openTopicFeedPage">
	onRefresh: () => void
	listHeader?: ReactElement
}

/**
 * Renders Home's sections and five-finding previews in one recycled list.
 */
export function TopicFeed({ topicFeed, state, onRefresh, listHeader }: TopicFeedProps) {
	// preserve a user's collapsed section until this feed generation ends
	const [openSection, setOpenSection] = useState<TopicSectionKey | null>(() => toInitialTopicSection(topicFeed))
	const [expandedTopicKeys, setExpandedTopicKeys] = useState<ReadonlySet<string>>(() => new Set())
	const rows = useMemo(
		() => toTopicFeedRows({ topicFeed, openSection, expandedTopicKeys }),
		[topicFeed, openSection, expandedTopicKeys],
	)
	const handleTopicToggle = (topicKey: string): void => {
		setExpandedTopicKeys((currentTopicKeys) => {
			// retain expansion for other topics and recycling passes
			const nextTopicKeys = new Set(currentTopicKeys)
			if (nextTopicKeys.has(topicKey)) {
				nextTopicKeys.delete(topicKey)
			} else {
				nextTopicKeys.add(topicKey)
			}
			return nextTopicKeys
		})
	}
	const handleSectionPress = (sectionKey: TopicSectionKey): void =>
		setOpenSection((currentSection) => (currentSection === sectionKey ? null : sectionKey))
	return (
		<FlashList
			ListHeaderComponent={listHeader}
			ListFooterComponent={Footer}
			data={rows}
			getItemType={(row) => row.kind}
			keyExtractor={(row) => row.key}
			refreshing={state.isReheating}
			onRefresh={onRefresh}
			contentContainerStyle={{ paddingBottom: 24 }}
			renderItem={({ item }) => (
				<FeedRow row={item} state={state} onSectionPress={handleSectionPress} onTopicToggle={handleTopicToggle} />
			)}
		/>
	)
}

// keep each recycling type free of another row's component state
function FeedRow({
	row,
	state,
	onSectionPress,
	onTopicToggle,
}: {
	row: TopicFeedRow
	state: TopicFeedProps["state"]
	onSectionPress: (sectionKey: TopicSectionKey) => void
	onTopicToggle: (topicKey: string) => void
}) {
	switch (row.kind) {
		case "pagination":
			return (
				<Pagination
					label="Topic feed pages"
					pageNumber={row.pageIndex + 1}
					pageCount={row.pageCount}
					onOpenPage={(pageNumber) => state.openTopicFeedPage?.(row.sectionKey, pageNumber - 1)}
				/>
			)
		case "section":
			return (
				<AccordionSection
					title={TOPICS_PAGE_SECTION_TITLES[row.sectionKey]}
					countLabel={toCountLabel(row.topicCount, "topic")}
					isExpanded={row.isExpanded}
					onToggle={() => onSectionPress(row.sectionKey)}
				/>
			)
		case "topic":
			return <Topic topic={row.topic} isFirstInSection={row.isFirstInSection} />
		case "findings":
			return <TopicFindingList topic={row.topic} findingRows={row.findingRows} state={state} />
		case "inspectionFindings":
			return <InspectionTopicFindings topic={row.topic} />
		case "empty":
			return <EmptyListCard text={row.text} className="mx-4 mb-2" />
		case "newTopic":
			return <NewTopicEmptyCard className="mx-4 mb-2" />
		case "more":
			return (
				// the toggle starts at the findings card's left edge, inside the card's margin
				<MoreButton
					isExpanded={row.isExpanded}
					moreCount={row.findingCount}
					onToggle={() => onTopicToggle(row.topicKey)}
					className="ml-4"
				/>
			)
	}
}
