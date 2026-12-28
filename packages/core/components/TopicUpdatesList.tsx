import { fetchRecentUpdatesVideo } from "@carlnotes/client/recentUpdatesVideoClient"
import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { ProfileAudience } from "@carlnotes/contracts/profiles"
import type { RecentUpdatesVideoQuery } from "@carlnotes/contracts/recentUpdatesVideo"
import {
	type NewsEvent,
	TOPIC_UPDATES_FAILED_TEXT,
	TOPIC_UPDATES_PAGE_SIZE,
	TOPIC_UPDATES_TITLE,
	TOPIC_UPDATES_WINDOW_LABELS,
	type TopicUpdatesPlace,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
	toEmptyTopicUpdatesText,
	topicUpdatesWindows,
} from "@carlnotes/contracts/topicUpdates"
import type { ComponentType, ReactNode } from "react"
import { type TopicFindingActions, useTopicFindingActions } from "../hooks/useTopicFindingActions"
import type { TopicUpdatesPageLoader } from "../hooks/useTopicUpdates"
import { useTopicUpdatesList } from "../hooks/useTopicUpdatesList"
import { useTopicUpdatesRecap } from "../hooks/useUpdatesRecap"
import {
	toNewsEventDetailsTexts,
	toNewsEventPodcastEpisode,
	toNewsEventText,
	toNewsEventTimeLabel,
	toPublishedTopicUpdate,
} from "../lib/newsEvents"
import { applyFindingChanges } from "../lib/topicFindingChanges"
import { pausePodcastEpisode } from "../stores/podcastEpisodePlayerStore"
import type { PodcastEpisodePlayButtonElements } from "./PodcastEpisodePlayButton"
import type { PublishedResultDetailsProps } from "./PublishedResultRow"
import type { RecentUpdatesVideoRequest } from "./RecentUpdatesVideoPlayer"
import { useTopicVideoDialog } from "./TopicVideoDialogProvider"

// one row as the platform draws it: the News Event, its number in the window, its title, the line under the title,
// how long ago it happened, whether it is the page's first, the Podcast Episode its play button plays, if it has
// one, and its Video button, if that Podcast Episode's row has a film
export type TopicUpdatesListRowProps = {
	findingActions: TopicFindingActions
	isLast: boolean
	newsEvent: NewsEvent
	rank: number
	text: string
	detailsTexts: string[]
	timeLabel: string
	podcastEpisode: PodcastEpisode | null
	publication: PublishedResultDetailsProps | null
}

// the platform elements of the news: the card, the heading that opens and closes the list with the window picker
// beside it, carl's recap, the picker and one of its options, the rows' list, one
// row, a line of text with an optional retry, the placeholder while a page loads, and the page buttons under the rows
export type TopicUpdatesListElements = {
	Card: ComponentType<{ children: ReactNode }>
	playButton?: PodcastEpisodePlayButtonElements
	RecentUpdatesVideoDialog?: ComponentType<{
		videoRequest: RecentUpdatesVideoRequest
		title: string
		onClose: () => void
	}>
	preloadDialog?: () => void
	Heading: ComponentType<{
		play?: ReactNode
		picker: ReactNode
		isExpanded: boolean
		onToggle: () => void
		children: ReactNode
	}>
	RecapSkeleton: ComponentType
	Recap: ComponentType<{ children: string; shouldReserveSpace?: boolean }>
	WindowPicker: ComponentType<{ label: string; children: ReactNode }>
	WindowOption: ComponentType<{ isSelected: boolean; onSelect: () => void; children: ReactNode }>
	List: ComponentType<{ children: ReactNode }>
	Row: ComponentType<TopicUpdatesListRowProps>
	Notice: ComponentType<{ onRetry?: () => void; children: ReactNode }>
	RowsSkeleton: ComponentType
	Pagination: ComponentType<{
		label: string
		pageNumber: number
		pageCount: number
		onOpenPage: (pageNumber: number) => void
	}>
}

// whose news it is, who reads it, what shows above the rows, how the app sends a visit event, and the platform's
// elements
type TopicUpdatesListProps = {
	// null for the signed-in user's own news on the home
	profileUserId: string | null
	teamId?: string
	userId: string | null
	sessionCacheKey?: string
	// show the recap above the rows and reserve its space during a Home recheck.
	recap?: string | null
	// the audience used for profile reads
	audience?: ProfileAudience
	// the first page of the first window's news, if it is already read, and that window, the week unless named
	firstPage?: TopicUpdatesResponse
	firstWindow?: TopicUpdatesWindow
	// the read of a page in place of the api's, such as an MCP view's tool call
	loadTopicUpdatesPage?: TopicUpdatesPageLoader
	prepareRecentUpdatesVideo?: (query: RecentUpdatesVideoQuery, userId: string | null) => RecentUpdatesVideoRequest
	captureVisitEvent: (event: VisitAnalyticsEvent, properties: AnalyticsEventProperties) => void
	elements: TopicUpdatesListElements
}

/**
 * Shows the news of a window under its title, as the search results list their rows: numbered, five to a page, with
 * the page buttons under the card. The picker beside the title chooses the week, the day, or the hour.
 */
export function TopicUpdatesList({
	recap,
	prepareRecentUpdatesVideo = startRecentUpdatesVideoRequest,
	elements,
	...topicUpdatesListOptions
}: TopicUpdatesListProps) {
	const { userId } = topicUpdatesListOptions
	const topicUpdatesList = useTopicUpdatesList(topicUpdatesListOptions)
	const { Card, Pagination } = elements
	const { open, dialog } = useTopicVideoDialog()
	const targetId = topicUpdatesListOptions.teamId ?? topicUpdatesListOptions.profileUserId ?? userId
	const anchor = topicUpdatesList.topicUpdatesPage?.recentUpdatesVideoAnchor
	const query: RecentUpdatesVideoQuery | null =
		anchor && targetId
			? {
					place: topicUpdatesList.place,
					targetId,
					anchor,
					window: topicUpdatesList.window,
					audience: topicUpdatesListOptions.audience ?? "user",
				}
			: null
	const { RecentUpdatesVideoDialog, playButton } = elements
	const allowed = topicUpdatesList.hasRecentUpdatesVideo && !topicUpdatesListOptions.loadTopicUpdatesPage
	return (
		<>
			<Card>
				<TopicUpdatesHeading
					elements={elements}
					window={topicUpdatesList.window}
					onSelect={topicUpdatesList.selectWindow}
					play={
						allowed &&
						query &&
						RecentUpdatesVideoDialog &&
						playButton && (
							<playButton.Button
								label="Play Brews News reel"
								onHover={elements.preloadDialog}
								size="sm"
								onPress={() => {
									elements.preloadDialog?.()
									const videoRequest = prepareRecentUpdatesVideo(query, userId)
									open({
										render: (onClose) => (
											<RecentUpdatesVideoDialog title="Brews News reel" videoRequest={videoRequest} onClose={onClose} />
										),
										release: () => videoRequest.controller.abort(),
									})
								}}
							>
								<playButton.Icon isPlaying={false} size="sm" />
							</playButton.Button>
						)
					}
					isExpanded={topicUpdatesList.isExpanded}
					onToggle={topicUpdatesList.toggle}
				/>
				{/* a closed list shows its heading alone */}
				{topicUpdatesList.isExpanded && (
					<TopicUpdatesNote
						recap={recap}
						targetId={targetId}
						userId={userId}
						place={topicUpdatesList.place}
						window={topicUpdatesList.window}
						audience={topicUpdatesListOptions.audience ?? "user"}
						usesPageRead={!topicUpdatesListOptions.loadTopicUpdatesPage}
						page={topicUpdatesList.topicUpdatesPage}
						hasFailed={topicUpdatesList.hasFailed}
						elements={elements}
					/>
				)}
				{topicUpdatesList.isExpanded && (
					<TopicUpdatesRows
						topicUpdatesPage={topicUpdatesList.topicUpdatesPage}
						place={topicUpdatesList.place}
						window={topicUpdatesList.window}
						pageNumber={topicUpdatesList.pageNumber}
						readerUserId={userId}
						hasFailed={topicUpdatesList.hasFailed}
						onRetry={topicUpdatesList.retry}
						elements={elements}
					/>
				)}
			</Card>
			{dialog}
			{/* the page buttons under the card, for an open list whose window holds more than one page */}
			{topicUpdatesList.isExpanded && topicUpdatesList.pageCount > 1 && (
				<Pagination
					label={`${TOPIC_UPDATES_TITLE} pages`}
					pageNumber={topicUpdatesList.pageNumber}
					pageCount={topicUpdatesList.pageCount}
					onOpenPage={topicUpdatesList.openPage}
				/>
			)}
		</>
	)
}

// The page supplies its own note on Home or in Nightshift. A profile or Team requests its selected window.
function TopicUpdatesNote({
	recap,
	targetId,
	userId,
	place,
	window,
	audience,
	usesPageRead,
	page,
	hasFailed,
	elements: { Recap, RecapSkeleton },
}: {
	recap?: string | null
	targetId: string | null
	userId: string | null
	place: TopicUpdatesPlace
	window: TopicUpdatesWindow
	audience: ProfileAudience
	usesPageRead: boolean
	page?: TopicUpdatesResponse
	hasFailed: boolean
	elements: TopicUpdatesListElements
}) {
	const needsNote = recap === undefined && usesPageRead && place !== "home" && Boolean(targetId)
	const query = useTopicUpdatesRecap(
		needsNote && targetId && page?.total ? { targetId, place, window, audience } : null,
		userId,
	)
	const note = recap ?? query.data
	if (note) {
		return <Recap shouldReserveSpace={needsNote}>{note}</Recap>
	}
	// keep room for a Home note while its sources are being checked again.
	const isRecheckingHome = place === "home" && usesPageRead && userId !== null && recap === undefined
	const isLoadingNote = needsNote && (!page || (page.total > 0 && query.isPending))
	return !hasFailed && (isRecheckingHome || isLoadingNote) ? <RecapSkeleton /> : null
}

/** The loading and loaded cards place their title, play action and periods in the same header. */
export function TopicUpdatesHeading({
	elements: { Heading, WindowPicker, WindowOption },
	play,
	window,
	onSelect,
	isExpanded,
	onToggle,
}: {
	elements: Pick<TopicUpdatesListElements, "Heading" | "WindowPicker" | "WindowOption">
	play: ReactNode
	window: TopicUpdatesWindow
	onSelect: (window: TopicUpdatesWindow) => void
	isExpanded: boolean
	onToggle: () => void
}) {
	return (
		<Heading
			play={play}
			isExpanded={isExpanded}
			onToggle={onToggle}
			picker={
				<WindowPicker label={`${TOPIC_UPDATES_TITLE} window`}>
					{topicUpdatesWindows.map((newsWindow) => (
						<WindowOption key={newsWindow} isSelected={newsWindow === window} onSelect={() => onSelect(newsWindow)}>
							{TOPIC_UPDATES_WINDOW_LABELS[newsWindow]}
						</WindowOption>
					))}
				</WindowPicker>
			}
		>
			{TOPIC_UPDATES_TITLE}
		</Heading>
	)
}

// the page read, where the list shows, the window, the page's number, who reads it, and what a retry does
type TopicUpdatesRowsProps = {
	topicUpdatesPage: TopicUpdatesResponse | undefined
	place: TopicUpdatesPlace
	window: TopicUpdatesWindow
	pageNumber: number
	readerUserId: string | null
	hasFailed: boolean
	onRetry: () => void
	elements: TopicUpdatesListElements
}

// the page's rows, or the line a failed, loading, or empty window shows
function TopicUpdatesRows({
	topicUpdatesPage,
	place,
	window,
	pageNumber,
	readerUserId,
	hasFailed,
	onRetry,
	elements: { List, Row, Notice, RowsSkeleton },
}: TopicUpdatesRowsProps) {
	const findingActions = useTopicFindingActions({ userId: readerUserId, shouldUpdateOptimistically: true })
	// a window that failed offers a retry, and one still loading shows the platform's placeholder
	if (!topicUpdatesPage) {
		return hasFailed ? <Notice onRetry={onRetry}>{TOPIC_UPDATES_FAILED_TEXT}</Notice> : <RowsSkeleton />
	}

	// a window with no News Event shows one line
	if (topicUpdatesPage.total === 0) {
		return <Notice>{toEmptyTopicUpdatesText(window)}</Notice>
	}

	// each row numbered across the window's pages, as the search results number theirs
	const firstRank = (pageNumber - 1) * TOPIC_UPDATES_PAGE_SIZE + 1
	const now = Date.now()
	return (
		<List>
			{topicUpdatesPage.newsEvents.map((newsEvent, index) => {
				// when the row happened, and the Podcast Episode its play button plays
				const timeLabel = toNewsEventTimeLabel(newsEvent, now)
				const podcastEpisode = toNewsEventPodcastEpisode(newsEvent, topicUpdatesPage.podcastEpisodes)
				return (
					<Row
						key={newsEvent.id}
						newsEvent={
							newsEvent.findingDetails
								? {
										...newsEvent,
										findingDetails: {
											...newsEvent.findingDetails,
											finding: applyFindingChanges(newsEvent.findingDetails.finding, findingActions.pendingChanges),
										},
									}
								: newsEvent
						}
						findingActions={findingActions}
						isLast={index === topicUpdatesPage.newsEvents.length - 1}
						rank={firstRank + index}
						text={toNewsEventText(newsEvent, readerUserId)}
						detailsTexts={toNewsEventDetailsTexts(newsEvent, timeLabel)}
						timeLabel={timeLabel}
						podcastEpisode={podcastEpisode}
						publication={toPublishedTopicUpdate(newsEvent, podcastEpisode, place)}
					/>
				)
			})}
		</List>
	)
}

// A press starts preparation while the player dialog loads.
function startRecentUpdatesVideoRequest(
	query: RecentUpdatesVideoQuery,
	userId: string | null,
): RecentUpdatesVideoRequest {
	pausePodcastEpisode()
	const controller = new AbortController()
	const read = fetchRecentUpdatesVideo(query, true, controller.signal)
	void read.catch(() => {})
	return { query, userId, controller, read }
}
