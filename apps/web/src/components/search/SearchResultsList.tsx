import type { SearchResultsPage } from "@carlnotes/contracts/search"
import { toFindingDisplayDate } from "@carlnotes/contracts/search"
import { toPublishedResultDetails } from "@carlnotes/core/components/PublishedResultRow"
import { useSearchResult } from "@carlnotes/core/hooks/useSearchResult"
import { cn } from "@carlnotes/nightshift/classNames"
import type { ComponentProps, ReactNode } from "react"
import { Pagination } from "@/components/common/Pagination"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import { TopicPostInfoButton } from "@/components/topicPost/TopicPostInfo"
import { RESOURCE_LIST_CARD_CLASS } from "@/lib/styleClasses"
import type { TopicFeedHandlers } from "@/providers/TopicFeedProvider"
import { PublishedResultRow, ResultTitleLink } from "./PublishedResultRow"
import { type LinkedSearchRow, SearchRowLine } from "./SearchRowParts"
import { TitleAndDetailsRow, TitleAndDetailsRowsSkeleton } from "./TitleAndDetailsRow"
import { TopicFindingResultRow } from "./TopicFindingResultRow"

// how the page row opens a page: links the caller renders, or buttons that call it back
type SearchPagination =
	| { renderPageLink: NonNullable<ComponentProps<typeof Pagination>["renderPageLink"]>; onOpenPage?: undefined }
	| { onOpenPage: (pageNumber: number) => void; renderPageLink?: undefined }

/**
 * The site search's results as the feed lists its findings: each row numbered, with a link to its page and a line
 * with its kind's icon, its kind, its topic, its age, and its count, and a podcast episode's play pill. A finding's row
 * is the feed's own, whose note opens on a click, with its topic after its age. The numbered page row under the list
 * opens the search's other pages.
 */
export function SearchResultsList({
	searchPage,
	searchPagination,
	loadingPageNumber,
	topicFeedHandlers,
}: {
	searchPage: SearchResultsPage
	searchPagination: SearchPagination
	// the page on its way, whose rows show as skeletons under the page row that opened it
	loadingPageNumber?: number
	// what a finding's note does on a read, a rating, a bookmark, or an open. the site's feed provider's if left out
	topicFeedHandlers?: TopicFeedHandlers
}) {
	// the number of the page's first row, counted across every page
	const firstRank = (searchPage.page - 1) * searchPage.pageSize + 1

	// the page the row marks as current, and how many rows the loading page holds
	const pageNumber = loadingPageNumber ?? searchPage.page
	const loadingRowCount = toSearchPageRowCount(searchPage, pageNumber)
	return (
		<>
			{/* the loading page's skeleton rows, or the page's rows, each drawing its own dashed separator */}
			{loadingPageNumber ? (
				<SearchResultsSkeleton rowCount={loadingRowCount} />
			) : (
				<div className={cn(RESOURCE_LIST_CARD_CLASS, "p-1")}>
					{searchPage.rows.map((searchRow, index) =>
						searchRow.kind === "finding" ? (
							<TopicFindingResultRow
								isSearchResult
								key={`${searchRow.kind}-${searchRow.id}`}
								finding={searchRow.finding}
								topic={searchRow.topic}
								occurredAt={toFindingDisplayDate(searchRow)}
								rank={firstRank + index}
								podcastEpisode={searchPage.podcastEpisodes.find(
									(podcastEpisode) => podcastEpisode.topicId === searchRow.topic.id,
								)}
								topicFeedHandlers={topicFeedHandlers}
							/>
						) : (
							<LinkedSearchResultRow
								key={`${searchRow.kind}-${searchRow.id}`}
								searchRow={searchRow}
								rank={firstRank + index}
							/>
						),
					)}
				</div>
			)}
			{/* the numbered pages, shown once there is more than one. the html holds one page, so its links show without
			    JavaScript too */}
			{searchPage.pageCount > 1 && (
				<SearchPageRow searchPage={searchPage} pageNumber={pageNumber} searchPagination={searchPagination} />
			)}
		</>
	)
}

/**
 * Returns how many rows a page of the search holds.
 */
export function toSearchPageRowCount(searchPage: SearchResultsPage, pageNumber: number): number {
	return Math.min(searchPage.pageSize, searchPage.rowCount - (pageNumber - 1) * searchPage.pageSize)
}

/**
 * A loading state for the search results: skeleton rows in the list's own card, so nothing shifts when the rows arrive.
 */
export function SearchResultsSkeleton({ rowCount }: { rowCount: number }) {
	return (
		<div aria-hidden="true" className={cn(RESOURCE_LIST_CARD_CLASS, "p-1")}>
			<TitleAndDetailsRowsSkeleton rowCount={rowCount} />
		</div>
	)
}

/**
 * The numbered pages under the search results. The html holds one page, so a row of links shows without JavaScript too.
 */
export function SearchPageRow({
	searchPage,
	pageNumber,
	searchPagination,
}: {
	searchPage: SearchResultsPage
	pageNumber: number
	searchPagination: SearchPagination
}) {
	const paginationProps = {
		ariaLabel: "Search result pages",
		className: "pt-4",
		pageNumber,
		pageCount: searchPage.pageCount,
	}
	return searchPagination.renderPageLink ? (
		<Pagination
			{...paginationProps}
			renderPageLink={searchPagination.renderPageLink}
			rowCount={searchPage.rowCount}
			isPagedOnServer
		/>
	) : (
		<Pagination {...paginationProps} onOpenPage={searchPagination.onOpenPage} />
	)
}

// a row with its own link, icon, and metadata in the shared layout. a click on a topic's row, anywhere but its title
// and its image, opens the topic's note, and one on a Topic Post's row opens the post's popup
function LinkedSearchResultRow({ searchRow, rank: searchResultRank }: { searchRow: LinkedSearchRow; rank: number }) {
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
			/>
		)
	}
	return (
		<TitleAndDetailsRow
			rank={searchResultRank}
			onPress={handleSearchResultPress}
			titleAside={searchResultTitleAside}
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
					inspectionKind={searchRow.topic.inspectionKind}
					isOpen={popup.isOpen}
					onOpenChange={popup.onOpenChange}
				/>
			)
		case "topicPost":
			return (
				<TopicPostInfoButton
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
