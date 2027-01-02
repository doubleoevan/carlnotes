import {
	type NewsEvent,
	type NewsEventKind,
	TOPIC_UPDATES_PAGE_SIZE,
	toNewsEventTopicKindFields,
} from "@carlnotes/contracts/topicUpdates"
import {
	TopicUpdatesList as SharedTopicUpdatesList,
	type TopicUpdatesListElements,
	type TopicUpdatesListRowProps,
} from "@carlnotes/core/components/TopicUpdatesList"
import {
	TopicUpdatesRecapSkeleton,
	type TopicUpdatesSkeletonElements,
} from "@carlnotes/core/components/TopicUpdatesListSkeleton"
import { toTopicPostTitle } from "@carlnotes/core/lib/topicPosts"
import { cn } from "@carlnotes/nightshift/classNames"
import {
	CalendarDays,
	ChevronDown,
	ChevronRight,
	Coffee,
	Globe,
	Heart,
	type LucideIcon,
	MessageCircle,
	Mic,
	PenLine,
} from "lucide-react-native"
import {
	type ComponentProps,
	type ComponentRef,
	createContext,
	type RefObject,
	useContext,
	useMemo,
	useRef,
	useState,
} from "react"
import { Pressable, View } from "react-native"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { Pagination } from "@/components/common/Pagination"
import { SkeletonPulse } from "@/components/common/SkeletonPulse"
import { WordByWordText } from "@/components/common/WordByWordText"
import { FindingChapterPill } from "@/components/podcast/PodcastEpisodePill"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { PublishedResultRow, ResultTitleLink } from "@/components/search/PublishedResultRow"
import { TitleAndDetailsRow, TitleAndDetailsRowsSkeleton } from "@/components/search/TitleAndDetailsRow"
import { TopicFindingResultRow } from "@/components/search/TopicFindingResultRow"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import { TopicPostInfo } from "@/components/topicPost/TopicPostInfo"
import { INFO_CARD_CLASS, NEWS_HEADING_ROW_CLASS, SKELETON_SHAPE_CLASS } from "@/sectionClasses"
import { toTypeRoleStyle } from "@/typeRoleStyles"
import { captureVisitEvent } from "@/visitAnalytics"

// the icon of each kind of row, the web's, which shows where a row has no image
const NEWS_EVENT_ICONS: Record<NewsEventKind, LucideIcon> = {
	podcastEpisode: Mic,
	topicPost: PenLine,
	comment: MessageCircle,
	reaction: Heart,
	finding: Globe,
	scheduleChange: CalendarDays,
}

import { PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS, PodcastEpisodePlayControl } from "../podcast/PodcastEpisodePlayButton"
// the app's elements the shared list composes, matching the web's card at phone width. a row is the search results'
// numbered row, and the page buttons are the search results' own
import { TopicVideoDialog } from "../podcast/TopicVideoDialog"

const RecentUpdatesVideoTriggerContext = createContext<RefObject<ComponentRef<typeof View> | null> | undefined>(
	undefined,
)

export const TOPIC_UPDATES_SKELETON_ELEMENTS: TopicUpdatesSkeletonElements = {
	Block: (props) => <View {...props} />,
	Shape: ({ className }) => <View className={cn(SKELETON_SHAPE_CLASS, className)} />,
}

export const TOPIC_UPDATES_LIST_ELEMENTS: TopicUpdatesListElements = {
	Card: ({ children }) => <View className={cn(INFO_CARD_CLASS, "self-stretch")}>{children}</View>,
	RecentUpdatesVideoDialog: TopicVideoDialog,
	playButton: {
		...PODCAST_EPISODE_PLAY_BUTTON_ELEMENTS,
		Button: function RecentUpdatesVideoPlayButton(props) {
			const ref = useContext(RecentUpdatesVideoTriggerContext)
			return <PodcastEpisodePlayControl {...props} ref={ref} />
		},
	},
	Heading: ({ picker, play, isExpanded, onToggle, children }) => (
		<View className={cn(NEWS_HEADING_ROW_CLASS, play && "gap-x-2", isExpanded && "mb-4")}>
			{/* the title and its cup at the size of a card section's title, behind the caret a card section opens and
			    closes with */}
			<View className="flex-row items-center gap-2">
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={String(children)}
					accessibilityState={{ expanded: isExpanded }}
					onPress={onToggle}
					className={cn("min-h-12 shrink flex-row items-center gap-2 active:opacity-75", play && "gap-1 sm:gap-2")}
				>
					<Icon as={isExpanded ? ChevronDown : ChevronRight} />
					<Icon as={Coffee} className="size-5 text-foreground" />
					<Text
						style={play ? undefined : toTypeRoleStyle("sectionTitle")}
						className={play ? "font-display text-base sm:text-xl" : "shrink"}
					>
						{children}
					</Text>
				</Pressable>
				{play}
			</View>
			{picker}
		</View>
	),
	RecapSkeleton: () => <TopicUpdatesRecapSkeleton {...TOPIC_UPDATES_SKELETON_ELEMENTS} />,
	Recap: ({ children }) => (
		<View className="mb-4">
			<WordByWordText>{children}</WordByWordText>
		</View>
	),
	WindowPicker: ({ label, children }) => (
		<View accessibilityLabel={label} className="flex-row items-center gap-1">
			{children}
		</View>
	),
	WindowOption: ({ isSelected, onSelect, children }) => (
		<Button
			variant={isSelected ? "secondary" : "ghost"}
			size="sm"
			accessibilityLabel={String(children)}
			accessibilityState={{ selected: isSelected }}
			onPress={onSelect}
		>
			<Text>{children}</Text>
		</Button>
	),
	List: ({ children }) => <View>{children}</View>,
	Row: NewsEventRow,
	Notice: ({ onRetry, children }) => (
		<View className="gap-3" accessibilityLiveRegion="polite">
			<Text className="text-sm text-muted-foreground">{children}</Text>
			{onRetry && (
				<Button variant="outline" accessibilityLabel="Retry the news" onPress={onRetry} className="self-start">
					<Text>Try again</Text>
				</Button>
			)}
		</View>
	),
	// the rows pulse on their own. the card around them is already loaded
	RowsSkeleton: () => (
		<SkeletonPulse>
			<TitleAndDetailsRowsSkeleton rowCount={TOPIC_UPDATES_PAGE_SIZE} />
		</SkeletonPulse>
	),
	Pagination: ({ label, pageNumber, pageCount, onOpenPage }) => (
		<View className="pt-3">
			<Pagination label={label} pageNumber={pageNumber} pageCount={pageCount} onOpenPage={onOpenPage} />
		</View>
	),
}

/**
 * The news of the signed-in home or of a profile in the app: the window picker, the search results' numbered rows, and
 * the page buttons under them.
 */
export function TopicUpdatesList(
	props: Omit<ComponentProps<typeof SharedTopicUpdatesList>, "elements" | "captureVisitEvent">,
) {
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	const elements = useMemo<TopicUpdatesListElements>(
		() => ({
			...TOPIC_UPDATES_LIST_ELEMENTS,
			// biome-ignore lint/correctness/noComponentHookFactories: the sheet retains the opening control in the shell
			RecentUpdatesVideoDialog: (props) => <TopicVideoDialog {...props} triggerRef={triggerRef} />,
		}),
		[],
	)
	return (
		<RecentUpdatesVideoTriggerContext.Provider value={triggerRef}>
			<SharedTopicUpdatesList {...props} captureVisitEvent={captureVisitEvent} elements={elements} />
		</RecentUpdatesVideoTriggerContext.Provider>
	)
}

// one row: its title and its image open what the row is about, and a tap anywhere else on it opens its note. a
// published Topic Post's row opens the post's info popup under the notebook and pen, and every other row its Topic's
// note. a Podcast Episode's row with a film has the Video pill beside its play pill
function NewsEventRow({
	findingActions,
	isLast,
	newsEvent,
	rank,
	text,
	detailsTexts,
	timeLabel,
	podcastEpisode,
	publication,
}: TopicUpdatesListRowProps) {
	const [isNoteOpen, setIsNoteOpen] = useState(false)

	// a published Topic Post's row opens that post's popup. a Podcast Episode's row plays its episode from its pill and
	// opens no note
	const topicPostId = newsEvent.kind === "topicPost" ? newsEvent.topicPostId : null
	if (newsEvent.kind === "finding" && newsEvent.findingDetails) {
		return (
			<TopicFindingResultRow
				{...newsEvent.findingDetails}
				occurredAt={newsEvent.occurredAt}
				rank={rank}
				isLast={isLast}
				podcastEpisode={podcastEpisode}
				topicFeedHandlers={findingActions.handlers}
				isPending={findingActions.pendingChanges.some((change) => change.findingId === newsEvent.findingId)}
			/>
		)
	}
	const hasTopicNote = newsEvent.kind === "comment" || newsEvent.kind === "reaction"
	const onPress = topicPostId || hasTopicNote ? () => setIsNoteOpen(true) : undefined
	const titleAside = topicPostId ? (
		<TopicPostInfo
			topicPostId={topicPostId}
			title={toTopicPostTitle({ title: newsEvent.title ?? "" })}
			isOpen={isNoteOpen}
			onOpenChange={setIsNoteOpen}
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
		return (
			<PublishedResultRow
				{...publication}
				rank={rank}
				className={cn(!isLast && "border-b border-dashed border-separator-strong")}
				accessibleLabel={`${text}, ${newsEvent.topicName}, ${timeLabel}`}
				label={text}
				onPress={onPress}
				titleAside={titleAside}
			/>
		)
	}
	return (
		<TitleAndDetailsRow
			rank={rank}
			className={cn(!isLast && "border-b border-dashed border-separator-strong")}
			onPress={onPress}
			titleAside={titleAside}
			title={
				<ResultTitleLink
					path={newsEvent.path}
					title={text}
					accessibleLabel={`${text}, ${newsEvent.topicName}, ${timeLabel}`}
				/>
			}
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
	return <Icon as={NEWS_EVENT_ICONS[newsEvent.kind]} className="size-4 text-muted-foreground" />
}
