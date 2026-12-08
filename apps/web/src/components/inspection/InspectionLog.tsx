import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	type InspectionLogElements,
	InspectionLog as SharedInspectionLog,
} from "@carlnotes/core/components/InspectionLog"
import { toInspectionBinderCopy } from "@carlnotes/core/components/TopicMemoriesDialog"
import { cn } from "@carlnotes/nightshift/classNames"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Pagination } from "@/components/common/Pagination"
import { PodcastEpisodeNumberPill } from "@/components/podcast/PodcastEpisodePill"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { TopicJournalButton } from "@/components/topic/TopicJournalButton"
import { DASHED_ROW_CLASS, RESOURCE_LIST_CARD_CLASS, STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { CommitTooltip } from "./CommitTooltip"

// each text tone's classes in a row: the time, the muted empty line, the running line shimmering as a running scan's
// does in the Brew diary, and a failure
const TEXT_TONE_CLASSES = {
	time: "shrink-0 text-sm",
	muted: "text-muted-foreground text-sm",
	running: "shimmer-text text-sm",
	error: "text-destructive text-sm",
} as const

// the Brew diary's collapsible section, card, and dashed rows, the commit in code, the film and podcast episode pills,
// and the page numbers
export const INSPECTION_LOG_ELEMENTS: InspectionLogElements = {
	Section: ({ title, titleAside, children }) => (
		<CollapsibleSection
			value="history"
			title={title}
			canWrapHeader
			titleAside={titleAside}
			hasStackedClosedDivider
			hasCompactHeader
		>
			{children}
		</CollapsibleSection>
	),
	Card: ({ children }) => <div className={cn(RESOURCE_LIST_CARD_CLASS, "p-1")}>{children}</div>,
	Row: ({ children }) => (
		<div className={cn(DASHED_ROW_CLASS, "flex flex-wrap items-center gap-x-1.5 gap-y-1 py-2.5 pr-1 pl-2")}>
			{children}
		</div>
	),
	// the time is formatted in the local time zone, so the server's markup can differ
	Text: ({ text, tone }) => (
		<span className={TEXT_TONE_CLASSES[tone]} suppressHydrationWarning={tone === "time"}>
			{text}
		</span>
	),
	// the commit in code under its subject's tooltip
	Link: ({ label, href, tooltip }) => (
		<CommitTooltip subject={tooltip}>
			<AnchorLink href={href} className={cn(STANDALONE_LINK_CLASS, "font-mono text-sm")}>
				{label}
			</AnchorLink>
		</CommitTooltip>
	),
	// the film's pill before the podcast episode's, at the row's right
	PodcastEpisodePill: ({ podcastEpisode }) => (
		<span className="ml-auto flex items-center gap-1.5">
			<PodcastEpisodeNumberPill podcastEpisode={podcastEpisode} isVideoPillShown />
		</span>
	),
	Pagination: ({ label, pageNumber, pageCount, onOpenPage }) => (
		<Pagination ariaLabel={label} pageNumber={pageNumber} pageCount={pageCount} onOpenPage={onOpenPage} />
	),
}

/**
 * The web's Audit log on an inspection Topic's page, in place of the Brew diary, with the Binder beside its title.
 */
export function InspectionLog({
	topic,
	onReloadTopicPage,
}: {
	topic: TopicResponse
	onReloadTopicPage: () => Promise<void>
}) {
	return (
		<SharedInspectionLog
			topic={topic}
			notebookButton={
				<TopicJournalButton
					topicId={topic.id}
					entryCount={topic.inspectionLogCount ?? topic.inspectionLog?.length ?? 0}
					topicMemoryCount={topic.topicMemoryCount}
					canRateTopicMemories={topic.canRateTopicMemories}
					copy={toInspectionBinderCopy(topic.inspectionRepository?.inspectionStatus === "running")}
					onTopicMemoryRemoved={onReloadTopicPage}
				/>
			}
			elements={INSPECTION_LOG_ELEMENTS}
		/>
	)
}
