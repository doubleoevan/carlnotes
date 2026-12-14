import { CARDS_PAGE_SIZE, type CardsPagePosition, toShownPageIndex } from "@carlnotes/contracts/cardPages"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useState } from "react"
import type { PageSelection } from "./usePagination"

// one page of a section's cards, and how many cards the whole section holds
export type CardsPageRows<Row> = { rows: Row[]; totalCount: number }

// the page of a section that a page read holds: its cards, which page it is, zero-based, and how many cards the whole
// section holds
export type LoadedCardsPage<Row> = { rows: Row[] } & CardsPagePosition

// a section the server pages: the key that names its list in the query cache, the page its page read holds, and the
// read of any other page. a section whose pages on screen are shorter than the server's names both sizes, and a page
// on screen then slices the server's page that holds it
export type ServerCardPages<Row> = {
	queryKey: readonly unknown[]
	loadedPage: LoadedCardsPage<Row>
	fetchPage: (page: number) => Promise<CardsPageRows<Row>>
	pageSize?: number
	fetchedPageSize?: number
}

// a section's key in the query cache, the rows its page read holds, where that page sits if the read names it, and the
// read of any other page
type ServerCardPagesOptions<Row> = Pick<ServerCardPages<Row>, "queryKey" | "fetchPage"> & {
	rows: Row[]
	position: CardsPagePosition | undefined
}

/**
 * Returns the server's pages of a section whose page read holds one page of it, or undefined if the read names no page
 * or holds the whole section. The server pages a section whose total is more than the rows its page read holds.
 */
export function toServerCardPages<Row>({
	queryKey,
	rows,
	position,
	fetchPage,
}: ServerCardPagesOptions<Row>): ServerCardPages<Row> | undefined {
	if (!position || position.totalCount <= rows.length) {
		return undefined
	}
	return { queryKey, loadedPage: { rows, ...position }, fetchPage }
}

// how long a page read ahead stays fresh, so opening it sends no request
const READ_AHEAD_PAGE_FRESH_MS = 60_000

// the query options of one server page's read, which the page asked for and a page read ahead share
type PageQuery<Row> = {
	queryKey: unknown[]
	queryFn: () => Promise<CardsPageRows<Row>>
	staleTime: number
	retry: false
}

/**
 * Pages through a card section the server pages, six cards at a time unless the section names its sizes. The page read
 * holds one page, and pagination.readAheadPage reads another page ahead once a reader points at its page button, so
 * opening it shows at once. The page shown stays on screen until the page asked for has loaded, and loadingPage names
 * the page asked for while it loads. loadedShownPage is the page on screen that starts the page read's rows.
 */
export function useServerPagedCards<Row>({
	queryKey,
	loadedPage,
	fetchPage,
	pageSize = CARDS_PAGE_SIZE,
	fetchedPageSize = pageSize,
}: ServerCardPages<Row>): {
	pageRows: Row[]
	pagination: Required<PageSelection>
	loadingPage: number | null
	loadedShownPage: number
} {
	// how many pages on screen one server page holds, and the server page that holds a page on screen
	const shownPagesPerFetchedPage = Math.max(1, Math.floor(fetchedPageSize / pageSize))
	const toFetchedPage = (page: number): number => Math.floor(page / shownPagesPerFetchedPage)

	// the page asked for, which starts at the page the page read holds and starts there again when that page changes
	const loadedShownPage = loadedPage.page * shownPagesPerFetchedPage
	const pageReaderId = useId()
	const [pageGeneration, setPageGeneration] = useState(0)
	const [requestedPage, setRequestedPage] = useState(loadedShownPage)
	const [trackedLoadedPage, setTrackedLoadedPage] = useState(loadedPage)

	// a replaced page read starts a new generation of page reads, back at the page it holds
	if (!isSameLoadedPage(trackedLoadedPage, loadedPage)) {
		setPageGeneration(pageGeneration + 1)
		setTrackedLoadedPage(loadedPage)
		setRequestedPage(loadedShownPage)
	}

	// the page asked for, kept inside the pages the total holds
	const { totalCount } = loadedPage
	const pageCount = Math.max(1, Math.ceil(totalCount / pageSize))
	const currentPage = toShownPageIndex({ page: requestedPage, totalCount, pageSize })

	// the read of one server page, kept fresh, which a changed total or a replaced loaded page reads again
	const toPageQuery = (fetchedPage: number): PageQuery<Row> => ({
		queryKey: [...queryKey, pageReaderId, pageGeneration, totalCount, fetchedPage],
		queryFn: () => fetchPage(fetchedPage),
		staleTime: READ_AHEAD_PAGE_FRESH_MS,
		retry: false,
	})

	// the server page that holds the page asked for, read unless the page read holds it, once it has loaded
	const currentFetchedPage = toFetchedPage(currentPage)
	const isCurrentPageLoaded = currentFetchedPage === loadedPage.page
	const currentPageQuery = useQuery({ ...toPageQuery(currentFetchedPage), enabled: !isCurrentPageLoaded })
	const requestedFetchedRows = isCurrentPageLoaded ? loadedPage.rows : currentPageQuery.data?.rows
	const queryClient = useQueryClient()

	// the page on screen: the page asked for once its server page has loaded, and the page shown before until then
	const [shownPage, setShownPage] = useState({ page: loadedShownPage, fetchedRows: loadedPage.rows })
	if (requestedFetchedRows && (shownPage.page !== currentPage || shownPage.fetchedRows !== requestedFetchedRows)) {
		setShownPage({ page: currentPage, fetchedRows: requestedFetchedRows })
	}
	const pageOnScreen = requestedFetchedRows ? { page: currentPage, fetchedRows: requestedFetchedRows } : shownPage

	// a server page that is one page on screen is shown whole, and a longer one is sliced to the page on screen
	const pageStartIndex = (pageOnScreen.page % shownPagesPerFetchedPage) * pageSize
	return {
		pageRows:
			shownPagesPerFetchedPage === 1
				? pageOnScreen.fetchedRows
				: pageOnScreen.fetchedRows.slice(pageStartIndex, pageStartIndex + pageSize),
		pagination: {
			page: pageOnScreen.page,
			pageCount,
			// asking again for a page whose read failed reads it again, and another page is asked for
			setPage: (page) => {
				if (page === currentPage && currentPageQuery.isError) {
					void currentPageQuery.refetch()
					return
				}
				setRequestedPage(page)
			},
			// read the server page that holds a page ahead, once, unless the page read holds it
			readAheadPage: (page) => {
				const fetchedPage = toFetchedPage(page)
				if (page >= 0 && page < pageCount && fetchedPage !== loadedPage.page) {
					void queryClient.prefetchQuery(toPageQuery(fetchedPage))
				}
			},
		},
		loadingPage: !requestedFetchedRows && currentPageQuery.isPending ? currentPage : null,
		loadedShownPage,
	}
}

// whether two loaded pages are one: the same cards at the same page of the same total
function isSameLoadedPage<Row>(loadedPageA: LoadedCardsPage<Row>, loadedPageB: LoadedCardsPage<Row>): boolean {
	return (
		loadedPageA.rows === loadedPageB.rows &&
		loadedPageA.page === loadedPageB.page &&
		loadedPageA.totalCount === loadedPageB.totalCount
	)
}
