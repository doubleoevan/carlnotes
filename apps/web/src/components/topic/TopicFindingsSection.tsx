import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { NO_SCRIPT_ROW_LIMIT } from "@carlnotes/contracts/seo"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { EMPTY_FILTERED_FINDINGS, EMPTY_TOPIC_FINDINGS } from "@carlnotes/core/lib/topicFeedLabels"
import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { useState } from "react"
import { RESOURCE_LIST_CARD_CLASS, SCRIPTED_HIDDEN_CLASS } from "@/lib/styleClasses"
import type { TopicFeedHandlers } from "@/providers/TopicFeedProvider"
import { CollapsibleSection } from "./CollapsibleSection"
import { MORE_UNDER_CARD_CLASS, MoreButton } from "./MoreButton"
import { TopicResource } from "./TopicResource"

// the section a feed card's more link opens without JavaScript
const TOPIC_FINDINGS_ANCHOR_ID = "findings"

// how many topic finding rows show before the expander
const MAX_TOPIC_FINDINGS = 5

// the topic findings section props
type TopicFindingsSectionProps = {
	topicFindings: TopicFinding[]
	hasAnyFindings: boolean
	isRatable: boolean
	isBookmarkable: boolean
	topicFeedHandlers: TopicFeedHandlers
	// the topic that each note popover's copied Markdown names, with its visibility
	topic: React.ComponentProps<typeof TopicResource>["topic"]
	// the unread count for the title row, built by the page that has the whole topic
	newCountInfo?: React.ReactNode
	// the topic's latest podcast episode, whose chapters put a pill on the findings that they narrate
	latestPodcastEpisode?: PodcastEpisode | null
}

// the topic page's collapsible topic findings list
export function TopicFindingsSection({
	topicFindings,
	hasAnyFindings,
	isRatable,
	isBookmarkable,
	topicFeedHandlers,
	topic,
	newCountInfo,
	latestPodcastEpisode,
}: TopicFindingsSectionProps) {
	return (
		<CollapsibleSection
			id={TOPIC_FINDINGS_ANCHOR_ID}
			value="findings"
			title={toTopicKindDefinition(topic).findingLabels.sectionTitle}
			titleAside={newCountInfo}
			hasClosedDivider
		>
			<TopicFindingList
				topicFindings={topicFindings}
				shouldRenderHiddenRows
				isRatable={isRatable}
				isBookmarkable={isBookmarkable}
				topicFeedHandlers={topicFeedHandlers}
				topic={topic}
				latestPodcastEpisode={latestPodcastEpisode}
				emptyText={hasAnyFindings ? EMPTY_FILTERED_FINDINGS : EMPTY_TOPIC_FINDINGS}
			/>
		</CollapsibleSection>
	)
}

// a topic's findings, what the user may do with the findings, the text shown with no findings, whether the html
// holds rows for a reader without JavaScript, the page the expander links for one, and the class of the list's card
type TopicFindingListProps = Omit<React.ComponentProps<typeof TopicResource>, "resource" | "rank" | "className"> & {
	topicFindings: TopicFinding[]
	emptyText: string
	// whether the html holds up to NO_SCRIPT_ROW_LIMIT rows, with those past five hidden until expanded, and the page
	// the expander links without JavaScript
	shouldRenderHiddenRows?: boolean
	topicPath?: string
	className?: string
}

/**
 * A topic's findings as numbered rows, five until the expander shows every row. A bookmarked row takes no number.
 * If shouldRenderHiddenRows, a reader without JavaScript sees up to NO_SCRIPT_ROW_LIMIT rows and no expander.
 */
export function TopicFindingList({
	topicFindings,
	emptyText,
	shouldRenderHiddenRows = false,
	topicPath,
	className,
	...topicResourceProps
}: TopicFindingListProps) {
	// the rows rendered: every row if expanded, the first NO_SCRIPT_ROW_LIMIT rows if shouldRenderHiddenRows, or five
	const [isExpanded, setIsExpanded] = useState(false)
	const renderedRowLimit = shouldRenderHiddenRows ? NO_SCRIPT_ROW_LIMIT : MAX_TOPIC_FINDINGS
	const renderedTopicFindings = isExpanded ? topicFindings : topicFindings.slice(0, renderedRowLimit)
	const moreTopicFindingsCount = topicFindings.length - MAX_TOPIC_FINDINGS

	// how many of the rendered rows are bookmarked. a bookmarked row sorts first and takes no number
	const pinnedRenderedCount = renderedTopicFindings.filter((topicFinding) => topicFinding.isBookmarked).length
	return (
		<>
			{/* topic finding rows, each drawing its own dashed separator.
			    a row past five hides with JavaScript until expanded */}
			<div className={cn(RESOURCE_LIST_CARD_CLASS, "p-1", className)}>
				{renderedTopicFindings.map((topicFinding, index) => (
					<TopicResource
						key={topicFinding.findingId}
						resource={topicFinding}
						rank={topicFinding.isBookmarked ? null : index - pinnedRenderedCount + 1}
						className={cn(!isExpanded && index >= MAX_TOPIC_FINDINGS && SCRIPTED_HIDDEN_CLASS)}
						{...topicResourceProps}
					/>
				))}
				{renderedTopicFindings.length === 0 && <p className="text-muted-foreground p-3 text-sm">{emptyText}</p>}
			</div>
			{/* the expander, which a reader without JavaScript sees as a link to the topic's findings on a feed card */}
			{moreTopicFindingsCount > 0 && (
				<MoreButton
					isExpanded={isExpanded}
					moreLabel={`+ ${moreTopicFindingsCount} more `}
					fullListHref={topicPath && `${topicPath}#${TOPIC_FINDINGS_ANCHOR_ID}`}
					onToggle={() => setIsExpanded(!isExpanded)}
					className={MORE_UNDER_CARD_CLASS}
				/>
			)}
		</>
	)
}
