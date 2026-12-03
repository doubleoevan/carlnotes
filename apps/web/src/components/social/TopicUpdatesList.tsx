import { type NewsEvent, type NewsEventKind, TOPIC_UPDATES_PAGE_SIZE } from "@carlnotes/contracts/topicUpdates"
import type { TopicPostInfoElements } from "@carlnotes/core/components/TopicPostInfo"
import {
	TopicUpdatesList as SharedTopicUpdatesList,
	type TopicUpdatesListElements,
	type TopicUpdatesListRowProps,
} from "@carlnotes/core/components/TopicUpdatesList"
import type { TopicUpdatesSkeletonElements } from "@carlnotes/core/components/TopicUpdatesListSkeleton"
import { toTopicPostTitle } from "@carlnotes/core/lib/topicPosts"
import { cn } from "@carlnotes/nightshift/classNames"
import { ChevronRight, Coffee, Globe, Heart, type LucideIcon, MessageCircle, Mic, PenLine } from "lucide-react"
import { type ComponentProps, useState } from "react"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { Pagination } from "@/components/common/Pagination"
import { WordByWordText } from "@/components/common/WordByWordText"
import { FindingChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Button } from "@/components/primitives/button"
import { PublishedResultRow, ResultTitleLink } from "@/components/search/PublishedResultRow"
import { TitleAndDetailsRow, TitleAndDetailsRowsSkeleton } from "@/components/search/TitleAndDetailsRow"
import { TopicFindingResultRow } from "@/components/search/TopicFindingResultRow"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import { TopicPostInfoButton } from "@/components/topicPost/TopicPostInfo"

import { useScrollRegionTabStop } from "@/hooks/useScrollRegionTabStop"
import {
	EXPANDER_CARET_CLASS,
	NEWS_HEADING_ROW_CLASS,
	RESOURCE_LIST_CARD_CLASS,
	SCROLL_REGION_FOCUS_CLASS,
	SKELETON_SHAPE_CLASS,
} from "@/lib/styleClasses"
import { captureVisitEvent } from "@/lib/visitAnalytics"

import { PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS } from "../podcast/PodcastEpisodePlayButton"
import { preloadTopicVideoDialog, TopicVideoDialog } from "../podcast/ReturnedTopicVideoDialog"

// the icon of each kind of row, which shows where a row has no image
const NEWS_EVENT_ICONS: Record<NewsEventKind, LucideIcon> = {
	podcastEpisode: Mic,
	topicPost: PenLine,
	comment: MessageCircle,
	reaction: Heart,
	finding: Globe,
}

export const TOPIC_UPDATES_SKELETON_ELEMENTS: TopicUpdatesSkeletonElements = {
	Block: (props) => <div {...props} />,
	Shape: ({ className }) => <div className={cn(SKELETON_SHAPE_CLASS, className)} />,
}

export const TOPIC_UPDATES_LIST_ELEMENTS: TopicUpdatesListElements = {
	Card: ({ children }) => <section className={cn(RESOURCE_LIST_CARD_CLASS, "p-5")}>{children}</section>,
	RecentUpdatesVideoDialog: TopicVideoDialog,
	playButton: PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS,
	preloadDialog: preloadTopicVideoDialog,
	Heading: ({ picker, play, isExpanded, onToggle, children }) => (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the title's button is the keyboard path
		// biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut to that button
		<div
			onClick={onToggle}
			className={cn(NEWS_HEADING_ROW_CLASS, play && "gap-x-2", "cursor-pointer", isExpanded && "mb-4")}
		>
			{/* the title and its cup at the size of a section's title, behind the caret a card section opens and closes
			    with */}
			<div className="flex shrink-0 items-center gap-2">
				<h2 className={cn("font-display text-xl", play && "whitespace-nowrap text-base sm:text-xl")}>
					<button
						type="button"
						aria-expanded={isExpanded}
						onClick={(event) => {
							event.stopPropagation()
							onToggle()
						}}
						className={cn("flex items-center gap-2 text-left", play && "gap-1 sm:gap-2")}
					>
						<ChevronRight className={cn(EXPANDER_CARET_CLASS, isExpanded && "rotate-90")} />
						<Coffee className="size-5 shrink-0" />
						{children}
					</button>
				</h2>
				{play}
			</div>
			{picker}
		</div>
	),
	RecapSkeleton: () => <div aria-hidden="true" className="pending-summary-note news-note-space mb-4" />,
	Recap: function Recap({ children, wasPending }) {
		const { ref, tabIndex } = useScrollRegionTabStop<HTMLParagraphElement>()
		return (
			<p
				ref={ref}
				tabIndex={tabIndex}
				className={cn(
					"font-display antialiased leading-relaxed tracking-wide mb-4",
					wasPending && ["news-note-space", SCROLL_REGION_FOCUS_CLASS],
				)}
			>
				<WordByWordText>{children}</WordByWordText>
			</p>
		)
	},
	WindowPicker: ({ label, children }) => (
		// a window's press chooses the window, which opens a closed list, and never closes an open one
		// biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own border and legend, and the group only names its three buttons
		// biome-ignore lint/a11y/useKeyWithClickEvents: the click only stops the heading's press, and the buttons take the keys
		<div
			role="group"
			aria-label={label}
			onClick={(event) => event.stopPropagation()}
			className="flex shrink-0 items-center gap-1"
		>
			{children}
		</div>
	),
	WindowOption: ({ isSelected, onSelect, children }) => (
		<Button variant={isSelected ? "secondary" : "ghost"} size="sm" aria-pressed={isSelected} onClick={onSelect}>
			{children}
		</Button>
	),
	List: ({ children }) => <div className="-mx-3">{children}</div>,
	Row: NewsEventRow,
	Notice: ({ onRetry, children }) => (
		<div className="space-y-3">
			<p className="text-muted-foreground text-sm">{children}</p>
			{onRetry && (
				<Button variant="outline" onClick={onRetry}>
					Try again
				</Button>
			)}
		</div>
	),
	RowsSkeleton: () => (
		<div className="-mx-3">
			<TitleAndDetailsRowsSkeleton rowCount={TOPIC_UPDATES_PAGE_SIZE} />
		</div>
	),
	Pagination: ({ label, pageNumber, pageCount, onOpenPage }) => (
		<Pagination
			ariaLabel={label}
			className="pt-3"
			pageNumber={pageNumber}
			pageCount={pageCount}
			onOpenPage={onOpenPage}
		/>
	),
}

/**
 * The news of the signed-in home or of a profile on the web: the window picker, the search results' numbered rows, and
 * the page buttons under them.
 */
export function TopicUpdatesList(
	props: Omit<ComponentProps<typeof SharedTopicUpdatesList>, "elements" | "captureVisitEvent">,
) {
	return (
		<SharedTopicUpdatesList {...props} captureVisitEvent={captureVisitEvent} elements={TOPIC_UPDATES_LIST_ELEMENTS} />
	)
}

/**
 * One row of the news: its title and its image open what the row is about, and a click anywhere else on it opens its
 * note. A published Topic Post's row opens the post's info popup under the notebook and pen, and every other row its
 * Topic's note, unless the row offers none, as in an MCP view, which reads no Topic. A Podcast Episode's row with a
 * film has the Video pill beside its play pill.
 */
export function NewsEventRow({
	findingActions,
	newsEvent,
	rank,
	text,
	detailsTexts,
	podcastEpisode,
	publication,
	isTopicNoteOffered = true,
	topicPostInfoElements,
}: TopicUpdatesListRowProps & {
	isTopicNoteOffered?: boolean
	// the elements an MCP view replaces in a Topic Post's info popup
	topicPostInfoElements?: Partial<TopicPostInfoElements>
}) {
	const [isNoteOpen, setIsNoteOpen] = useState(false)

	// a published Topic Post's row opens that post's popup. a Podcast Episode's row plays its episode from its pill and
	// opens no note
	const topicPostId = newsEvent.kind === "topicPost" ? newsEvent.topicPostId : null
	if (isTopicNoteOffered && newsEvent.kind === "finding" && newsEvent.findingDetails) {
		return (
			<TopicFindingResultRow
				{...newsEvent.findingDetails}
				occurredAt={newsEvent.occurredAt}
				rank={rank}
				podcastEpisode={podcastEpisode}
				topicFeedHandlers={findingActions.handlers}
			/>
		)
	}
	const hasTopicNote = isTopicNoteOffered && (newsEvent.kind === "comment" || newsEvent.kind === "reaction")
	const onPress = topicPostId || hasTopicNote ? () => setIsNoteOpen(true) : undefined
	const titleAside = topicPostId ? (
		<TopicPostInfoButton
			topicPostId={topicPostId}
			title={toTopicPostTitle({ title: newsEvent.title ?? "" })}
			isOpen={isNoteOpen}
			onOpenChange={setIsNoteOpen}
			elements={topicPostInfoElements}
		/>
	) : (
		hasTopicNote && <TopicNotePopover topicId={newsEvent.topicId} isOpen={isNoteOpen} onOpenChange={setIsNoteOpen} />
	)
	if (publication) {
		return <PublishedResultRow {...publication} rank={rank} label={text} onPress={onPress} titleAside={titleAside} />
	}
	return (
		<TitleAndDetailsRow
			rank={rank}
			onPress={onPress}
			titleAside={titleAside}
			title={<ResultTitleLink path={newsEvent.path} title={text} />}
			details={
				<>
					<NewsEventImage newsEvent={newsEvent} />
					<DotSeparatedTexts texts={detailsTexts} />
					{newsEvent.findingId && newsEvent.kind === "finding" && (
						<FindingChapterPill podcastEpisode={podcastEpisode} findingId={newsEvent.findingId} />
					)}
				</>
			}
		/>
	)
}

// a row's image where a search result's goes: its Podcast Episode's, its published Topic Post's, or its Topic's
// thumbnail, which opens what the title opens, or its kind's icon
function NewsEventImage({ newsEvent }: { newsEvent: NewsEvent }) {
	if (newsEvent.image) {
		return <TopicImageLink image={newsEvent.image} size="thumbnail" name={newsEvent.topicName} path={newsEvent.path} />
	}
	const NewsEventIcon = NEWS_EVENT_ICONS[newsEvent.kind]
	return <NewsEventIcon className="size-[18px] shrink-0" aria-hidden />
}
