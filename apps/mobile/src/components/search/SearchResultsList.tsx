import { toTeamAvatarImagePath } from "@carlnotes/contracts/avatars"
import type { FindingSearchRow, SearchResultsPage, SearchRow } from "@carlnotes/contracts/search"
import { toFindingDisplayDate } from "@carlnotes/contracts/search"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicImageUrls } from "@carlnotes/contracts/topicImages"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { toPublishedResultDetails } from "@carlnotes/core/components/PublishedResultRow"
import { useSearchResult } from "@carlnotes/core/hooks/useSearchResult"
import type { TopicFindingActions } from "@carlnotes/core/hooks/useTopicFindingActions"
import { applySearchFindingChanges } from "@carlnotes/core/lib/topicFindingChanges"
import { cn } from "@carlnotes/nightshift/classNames"
import type { LucideIcon } from "lucide-react-native"
import type { ReactNode } from "react"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TopicFindingListCard } from "@/components/topic/TopicFindingList"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import { TOPIC_KIND_ICONS } from "@/components/topic/topicKindIcons"
import { TopicPostInfo } from "@/components/topicPost/TopicPostInfo"
import { PublishedResultRow, ResultTitleLink } from "./PublishedResultRow"
import { TitleAndDetailsRow } from "./TitleAndDetailsRow"
import { TopicFindingResultRow } from "./TopicFindingResultRow"
import { TopicSearchResultDetails } from "./TopicSearchResultDetails"

// findings share the feed's row. every other result links to its own page
type LinkedSearchRow = Exclude<SearchRow, FindingSearchRow>

/**
 * Lists mixed search results in the feed's card with the web's ranks, metadata, and finding sheets.
 */
export function SearchResultsList({ pages, state }: { pages: SearchResultsPage[]; state: TopicFindingActions }) {
	// preserve ranks across appended pages and show pending changes from the shared finding actions
	const searchPages = pages.map((page) => applySearchFindingChanges(page, state.pendingChanges))
	const lastPage = searchPages.at(-1)
	return (
		<TopicFindingListCard>
			{searchPages.flatMap((searchPage) =>
				searchPage.rows.map((searchRow, searchRowIndex) => {
					// carry only search-specific metadata into the existing feed row
					const searchResultRank = (searchPage.page - 1) * searchPage.pageSize + searchRowIndex + 1
					const isLast = searchPage === lastPage && searchRowIndex === searchPage.rows.length - 1
					return searchRow.kind === "finding" ? (
						<TopicFindingResultRow
							isSearchResult
							key={searchRow.id}
							finding={searchRow.finding}
							topic={searchRow.topic}
							occurredAt={toFindingDisplayDate(searchRow)}
							rank={searchResultRank}
							isLast={isLast}
							podcastEpisode={searchPage.podcastEpisodes.find((episode) => episode.topicId === searchRow.topic.id)}
							topicFeedHandlers={state.handlers}
							isPending={state.pendingChanges.some((change) => change.findingId === searchRow.id)}
						/>
					) : (
						<LinkedSearchResultRow
							key={`${searchRow.kind}:${searchRow.id}`}
							searchRow={searchRow}
							rank={searchResultRank}
							isLast={isLast}
						/>
					)
				}),
			)}
		</TopicFindingListCard>
	)
}

// preserve native navigation, touch targets, and separators inside the shared row
function LinkedSearchResultRow({
	searchRow,
	rank: searchResultRank,
	isLast,
}: {
	searchRow: LinkedSearchRow
	rank: number
	isLast: boolean
}) {
	// a tap on a topic's row, anywhere but its title and its image, opens the topic's note, and one on a Topic Post's
	// row opens the post's popup
	const {
		trackOpen: trackSearchResultOpen,
		onPress: handleSearchResultPress,
		popup: searchResultPopup,
	} = useSearchResult(searchRow.kind, searchResultRank)
	const searchResultTitleAside = toSearchRowTitleAside(searchRow, searchResultPopup)
	if (searchRow.kind === "podcastEpisode" || searchRow.kind === "topicPost") {
		return (
			<PublishedResultRow
				onOpenTitle={trackSearchResultOpen}
				{...toPublishedResultDetails(searchRow)}
				videoSurface="search"
				rank={searchResultRank}
				onPress={handleSearchResultPress}
				titleAside={searchResultTitleAside}
				className={cn(!isLast && "border-b border-dashed border-separator-strong")}
			/>
		)
	}
	return (
		<TitleAndDetailsRow
			rank={searchResultRank}
			onPress={handleSearchResultPress}
			titleAside={searchResultTitleAside}
			className={cn(!isLast && "border-b border-dashed border-separator-strong")}
			title={<ResultTitleLink onOpenTitle={trackSearchResultOpen} path={searchRow.path} title={searchRow.name} />}
			details={<SearchRowLine searchRow={searchRow} />}
		/>
	)
}

// the control right after a row's title: the button that opens a topic's note, the one that opens a Topic Post's
// popup, and none on every other kind
function toSearchRowTitleAside(
	searchRow: LinkedSearchRow,
	popup: { isOpen: boolean; onOpenChange: (isOpen: boolean) => void },
): ReactNode {
	switch (searchRow.kind) {
		case "topic":
			return (
				<TopicNotePopover
					topicId={searchRow.topic.id}
					rowTopic={searchRow.topic}
					isOpen={popup.isOpen}
					onOpenChange={popup.onOpenChange}
				/>
			)
		case "topicPost":
			return (
				<TopicPostInfo
					topicPostId={searchRow.id}
					title={searchRow.name}
					isOpen={popup.isOpen}
					onOpenChange={popup.onOpenChange}
				/>
			)
		default:
			return null
	}
}

// a row's line: its icon where a finding's favicon goes, then its details
function SearchRowLine({ searchRow }: { searchRow: OtherSearchRow }) {
	return (
		<>
			<SearchRowIcon searchRow={searchRow} />
			<SearchRowDetails searchRow={searchRow} />
		</>
	)
}

// reuse the app's avatar fallback and the web's kind icons
type OtherSearchRow = Exclude<LinkedSearchRow, { kind: "podcastEpisode" | "topicPost" }>

function SearchRowIcon({ searchRow }: { searchRow: OtherSearchRow }) {
	if (searchRow.kind === "team") {
		return (
			<Avatar
				size={16}
				ownerId={searchRow.team.teamId}
				name={searchRow.team.name}
				imageUrl={
					searchRow.team.avatarVersion
						? toTeamAvatarImagePath(searchRow.team.teamId, searchRow.team.avatarVersion)
						: null
				}
			/>
		)
	}
	if (searchRow.kind === "user") {
		return (
			<Avatar
				size={16}
				ownerId={searchRow.user.userId}
				name={searchRow.user.username}
				imageUrl={toUserAvatarImagePath(searchRow.user.userId, searchRow.user.avatarVersion)}
			/>
		)
	}
	// a topic's image, a podcast episode's own, and a Topic Post's own or its topic's until its own is drawn
	return (
		<SearchRowImage
			searchRow={searchRow}
			image={searchRow.topic.image}
			KindIcon={TOPIC_KIND_ICONS[toTopicKindDefinition(searchRow.topic).topicKindIcon]}
		/>
	)
}

// a row's image, which opens the row's page as its title does, or its kind's icon for a row with no image
function SearchRowImage({
	searchRow,
	image,
	KindIcon,
}: {
	searchRow: Extract<LinkedSearchRow, { kind: "topic" }>
	image: TopicImageUrls | null
	KindIcon: LucideIcon
}) {
	if (!image) {
		return <Icon as={KindIcon} className="size-4 text-muted-foreground" />
	}
	return (
		<TopicImageLink
			topic={searchRow.topic}
			image={image}
			size="thumbnail"
			name={searchRow.name}
			path={searchRow.path}
		/>
	)
}

// match each kind's web metadata and reuse the same episode pill as findings
function SearchRowDetails({ searchRow }: { searchRow: OtherSearchRow }) {
	switch (searchRow.kind) {
		case "topic":
			return (
				<TopicSearchResultDetails
					topic={searchRow.topic}
					viewerCount={searchRow.count ?? 0}
					subscriberCount={searchRow.subscriberCount}
					latestPodcastEpisode={searchRow.topic.latestPodcastEpisode}
					videoSurface="search"
				/>
			)
		case "team":
			return (
				<DotSeparatedTexts
					texts={["Team", toCountLabel(searchRow.topicCount, "topic"), toCountLabel(searchRow.memberCount, "member")]}
				/>
			)
		case "user":
			return <Text className="text-xs text-muted-foreground">Café</Text>
	}
}
