import { type NewsEvent, type NewsEventKind, toNewsEventTopicKindFields } from "@carlnotes/contracts/topicUpdates"
import type { TopicPostInfoElements } from "@carlnotes/core/components/TopicPostInfo"
import {
	TopicUpdatesList as SharedTopicUpdatesList,
	type TopicUpdatesListElements,
	type TopicUpdatesListRowProps,
} from "@carlnotes/core/components/TopicUpdatesList"
import { toTopicPostTitle } from "@carlnotes/core/lib/topicPosts"
import { CalendarDays, Globe, Heart, type LucideIcon, MessageCircle, Mic, PenLine } from "lucide-react"
import { type ComponentProps, useState } from "react"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { Pagination } from "@/components/common/Pagination"
import { WordByWordText } from "@/components/common/WordByWordText"
import { FindingChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Button } from "@/components/primitives/button"
import { PublishedResultRow, ResultTitleLink } from "@/components/search/PublishedResultRow"
import { TitleAndDetailsRow } from "@/components/search/TitleAndDetailsRow"
import { TopicFindingResultRow } from "@/components/search/TopicFindingResultRow"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import { TopicPostInfoButton } from "@/components/topicPost/TopicPostInfo"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS } from "../podcast/PodcastEpisodePlayButton"
import { preloadTopicVideoDialog, TopicVideoDialog } from "../podcast/ReturnedTopicVideoDialog"
import { TOPIC_UPDATES_LAYOUT } from "./topicUpdatesLayout"

// the icon of each kind of row, which shows where a row has no image
const NEWS_EVENT_ICONS: Record<NewsEventKind, LucideIcon> = {
	podcastEpisode: Mic,
	topicPost: PenLine,
	comment: MessageCircle,
	reaction: Heart,
	finding: Globe,
	scheduleChange: CalendarDays,
}

export const TOPIC_UPDATES_LIST_ELEMENTS: TopicUpdatesListElements = {
	...TOPIC_UPDATES_LAYOUT,
	RecentUpdatesVideoDialog: TopicVideoDialog,
	playButton: PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS,
	preloadDialog: preloadTopicVideoDialog,
	Recap: ({ children, shouldReserveSpace }) => (
		<div className="mb-4">
			<WordByWordText shouldReserveSpace={shouldReserveSpace}>{children}</WordByWordText>
		</div>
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
		hasTopicNote && (
			<TopicNotePopover
				topicId={newsEvent.topicId}
				rowTopic={toNewsEventTopicKindFields(newsEvent)}
				isOpen={isNoteOpen}
				onOpenChange={setIsNoteOpen}
			/>
		)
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
		return (
			<TopicImageLink
				topic={toNewsEventTopicKindFields(newsEvent)}
				image={newsEvent.image}
				size="thumbnail"
				name={newsEvent.topicName}
				path={newsEvent.path}
			/>
		)
	}
	const NewsEventIcon = NEWS_EVENT_ICONS[newsEvent.kind]
	return <NewsEventIcon className="size-[18px] shrink-0" aria-hidden />
}
