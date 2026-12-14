// a card section the server pages: the page read's page shows at once with no other page read, a page read ahead once a
// reader points at its button opens with no request, a page opened is read once and stays fresh, and a page that was
// not read ahead shows once it loads. a page shorter than the server's is sliced from the server page that holds it, a
// page that loads is named, and a later page of a Topic's scan history is read from the server page that holds it
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as topicClient from "@carlnotes/client/topicClient"
import { CARDS_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type { TopicScan, TopicScansPage } from "@carlnotes/contracts/topics"
import {
	type CardsPageRows,
	type LoadedCardsPage,
	useServerPagedCards,
} from "@carlnotes/core/hooks/useServerPagedCards"
import { toTopicScanPages } from "@carlnotes/core/lib/topicScanPages"
import { act } from "react"
import { Pagination } from "@/components/common/Pagination"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// every spy back after each test
afterEach(() => {
	mock.restore()
})

// eight pages of six cards, each card named by its page and its place on the page
const TOTAL_COUNT = 8 * CARDS_PAGE_SIZE
function toPageRows(page: number): string[] {
	return Array.from({ length: CARDS_PAGE_SIZE }, (_, index) => `card-${page}-${index}`)
}

// the page read's first page, kept as one object so the hook sees one loaded page
const LOADED_PAGE: LoadedCardsPage<string> = { rows: toPageRows(0), page: 0, totalCount: TOTAL_COUNT }

// a page read that records each page it is asked for, and holds a page back until the test lets it load
function toPageFetcher(heldPage?: number): {
	fetchPage: (page: number) => Promise<CardsPageRows<string>>
	requestedPages: number[]
	loadHeldPage: () => void
} {
	const requestedPages: number[] = []
	let loadHeldPage = (): void => {}
	const fetchPage = (page: number): Promise<CardsPageRows<string>> => {
		requestedPages.push(page)
		const pageRows = { rows: toPageRows(page), totalCount: TOTAL_COUNT }
		if (page !== heldPage) {
			return Promise.resolve(pageRows)
		}
		return new Promise((resolve) => {
			loadHeldPage = () => resolve(pageRows)
		})
	}
	return { fetchPage, requestedPages, loadHeldPage: () => loadHeldPage() }
}

test("a section reads no other page on mount, and a page opened is read once and stays fresh", async () => {
	// the first page shows at once, and no page its buttons open is read
	const { fetchPage, requestedPages } = toPageFetcher()
	const harness = await renderTestHook(() =>
		useServerPagedCards({ queryKey: ["test-cards"], loadedPage: LOADED_PAGE, fetchPage }),
	)
	expect(harness.read().pageRows).toEqual(toPageRows(0))
	expect(harness.read().pagination.pageCount).toBe(8)
	await act(async () => Bun.sleep(10))
	expect(requestedPages).toEqual([])

	// opening page 6 reads it once
	await act(async () => harness.read().pagination.setPage(5))
	await waitForHook(() => harness.read().pagination.page === 5)
	expect(harness.read().pageRows).toEqual(toPageRows(5))
	expect(requestedPages).toEqual([5])

	// opening the first page and page 6 again while both stay fresh sends no request
	await act(async () => harness.read().pagination.setPage(0))
	await act(async () => harness.read().pagination.setPage(5))
	expect(harness.read().pageRows).toEqual(toPageRows(5))
	expect(requestedPages).toEqual([5])
	await harness.close()
})

test("a page read ahead once a reader points at its button opens with no second request", async () => {
	// pointing at page 3's button reads it once, and pointing again or at the page read's page reads nothing
	const { fetchPage, requestedPages } = toPageFetcher()
	const pagedCardsHarness = await renderTestHook(() =>
		useServerPagedCards({ queryKey: ["test-cards"], loadedPage: LOADED_PAGE, fetchPage }),
	)
	await act(async () => pagedCardsHarness.read().pagination.readAheadPage(2))
	await act(async () => pagedCardsHarness.read().pagination.readAheadPage(2))
	await act(async () => pagedCardsHarness.read().pagination.readAheadPage(0))
	await waitForHook(() => requestedPages.length === 1)
	expect(requestedPages).toEqual([2])

	// opening page 3 shows it at once, from the page read ahead
	await act(async () => pagedCardsHarness.read().pagination.setPage(2))
	expect(pagedCardsHarness.read().pageRows).toEqual(toPageRows(2))
	expect(pagedCardsHarness.read().pagination.page).toBe(2)
	expect(requestedPages).toEqual([2])
	await pagedCardsHarness.close()
})

test("a page button reads its page ahead once a pointer moves onto it or it takes focus", async () => {
	// the section's page buttons, drawn from the hook's pagination
	const { fetchPage, requestedPages } = toPageFetcher()
	const pagedCardsHarness = await renderTestHook(
		() => useServerPagedCards({ queryKey: ["test-cards"], loadedPage: LOADED_PAGE, fetchPage }),
		({ pagination }) => (
			<Pagination
				ariaLabel="Cards pages"
				pageNumber={pagination.page + 1}
				pageCount={pagination.pageCount}
				onOpenPage={(pageNumber) => pagination.setPage(pageNumber - 1)}
				onReadAheadPage={(pageNumber) => pagination.readAheadPage(pageNumber - 1)}
			/>
		),
	)
	const toPageButton = (label: string): HTMLButtonElement | undefined =>
		[...pagedCardsHarness.container.querySelectorAll("button")].find((button) => button.textContent === label)

	// a pointer on page 2's button reads page 2, and focus on page 3's button reads page 3
	await act(async () => toPageButton("2")?.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true })))
	await act(async () => toPageButton("3")?.focus())
	await waitForHook(() => requestedPages.length === 2)
	expect(requestedPages).toEqual([1, 2])
	await pagedCardsHarness.close()
})

test("a page that was not read ahead shows once it loads, and the page shown stays until then", async () => {
	// page 5 is held back while it loads
	const { fetchPage, requestedPages, loadHeldPage } = toPageFetcher(4)
	const harness = await renderTestHook(() =>
		useServerPagedCards({ queryKey: ["test-cards"], loadedPage: LOADED_PAGE, fetchPage }),
	)

	// asking for page 5 keeps the first page on screen while page 5 loads
	await act(async () => harness.read().pagination.setPage(4))
	expect(requestedPages).toEqual([4])
	expect(harness.read().pageRows).toEqual(toPageRows(0))
	expect(harness.read().pagination.page).toBe(0)

	// page 5 shows once it has loaded
	await act(async () => loadHeldPage())
	await waitForHook(() => harness.read().pagination.page === 4)
	expect(harness.read().pageRows).toEqual(toPageRows(4))
	await harness.close()
})

// a history of 120 scans the server reads 50 at a time, shown five to a page
const SCAN_COUNT = 120
function toScanRows(fetchedPage: number): string[] {
	const rowCount = Math.min(50, SCAN_COUNT - fetchedPage * 50)
	return Array.from({ length: rowCount }, (_, index) => `scan-${fetchedPage * 50 + index}`)
}

// the page read's first 50 scans, kept as one object so the hook sees one loaded page
const LOADED_SCANS_PAGE: LoadedCardsPage<string> = { rows: toScanRows(0), page: 0, totalCount: SCAN_COUNT }

test("pages shorter than the server's are sliced from the server page that holds them, and one that loads is named", async () => {
	// the server's third page is held back while it loads
	const requestedPages: number[] = []
	let loadHeldPage = (): void => {}
	const fetchPage = (fetchedPage: number): Promise<CardsPageRows<string>> => {
		requestedPages.push(fetchedPage)
		const pageRows = { rows: toScanRows(fetchedPage), totalCount: SCAN_COUNT }
		return fetchedPage === 2
			? new Promise((resolve) => {
					loadHeldPage = () => resolve(pageRows)
				})
			: Promise.resolve(pageRows)
	}
	const harness = await renderTestHook(() =>
		useServerPagedCards({
			queryKey: ["test-scans"],
			loadedPage: LOADED_SCANS_PAGE,
			fetchPage,
			pageSize: 5,
			fetchedPageSize: 50,
		}),
	)

	// the first page is five scans of the page read
	expect(harness.read().pageRows).toEqual(toScanRows(0).slice(0, 5))
	expect(harness.read().pagination.pageCount).toBe(24)

	// page 3 is sliced from the page read with no request, and pointing at its button reads nothing
	await act(async () => harness.read().pagination.readAheadPage(2))
	await act(async () => harness.read().pagination.setPage(2))
	expect(harness.read().pageRows).toEqual(["scan-10", "scan-11", "scan-12", "scan-13", "scan-14"])
	expect(harness.read().loadingPage).toBeNull()
	expect(requestedPages).toEqual([])

	// page 12 needs the server's second page, which shows once it loads
	await act(async () => harness.read().pagination.setPage(11))
	await waitForHook(() => harness.read().pagination.page === 11)
	expect(harness.read().pageRows).toEqual(["scan-55", "scan-56", "scan-57", "scan-58", "scan-59"])
	expect(requestedPages).toEqual([1])

	// page 24 is named as loading until the server's held third page loads, and the page shown stays until then
	await act(async () => harness.read().pagination.setPage(23))
	expect(harness.read().loadingPage).toBe(23)
	expect(harness.read().pagination.page).toBe(11)
	await act(async () => loadHeldPage())
	await waitForHook(() => harness.read().pagination.page === 23)
	expect(harness.read().pageRows).toEqual(["scan-115", "scan-116", "scan-117", "scan-118", "scan-119"])
	expect(harness.read().loadingPage).toBeNull()
	await harness.close()
})

test("a replaced first page invalidates read-ahead rows even when the total is unchanged", async () => {
	const before = toPageFetcher()
	const harness = await renderTestHook(() =>
		useServerPagedCards({ queryKey: ["same-count"], loadedPage: LOADED_PAGE, fetchPage: before.fetchPage }),
	)
	await act(async () => harness.read().pagination.readAheadPage(1))
	await waitForHook(() => before.requestedPages.includes(1))
	const replacement = { ...LOADED_PAGE, rows: ["updated"] }
	const after = async (page: number) => ({ rows: [`new-${page}`], totalCount: TOTAL_COUNT })
	await harness.render(() =>
		useServerPagedCards({ queryKey: ["same-count"], loadedPage: replacement, fetchPage: after }),
	)
	await act(async () => harness.read().pagination.setPage(1))
	await waitForHook(() => harness.read().pagination.page === 1)
	expect(harness.read().pageRows).toEqual(["new-1"])
	await harness.close()
})

// a Topic's history of 320 scans, each scan named by its place in the history, newest first
const TOPIC_SCAN_COUNT = 320
function toTopicScans(fetchedPage: number): TopicScan[] {
	return Array.from({ length: 50 }, (_, index) => ({ id: `scan-${fetchedPage * 50 + index}` }) as TopicScan)
}

// the topic page read's newest 50 scans, kept as one array so the hook sees one loaded page
const NEWEST_TOPIC_SCANS = toTopicScans(0)

test("page 11 of a Topic's scan history shows its five scans from the server's page of fifty that holds them", async () => {
	// the server's pages of fifty scans, each read recorded
	const requestedScanPages: number[] = []
	spyOn(topicClient, "fetchTopicScansPage").mockImplementation(async (_topicId, page) => {
		requestedScanPages.push(page)
		return { scans: toTopicScans(page), totalCount: TOPIC_SCAN_COUNT } as TopicScansPage
	})
	const harness = await renderTestHook(() =>
		useServerPagedCards(
			toTopicScanPages({
				id: "topic-1",
				scans: NEWEST_TOPIC_SCANS,
				scansPage: { page: 0, totalCount: TOPIC_SCAN_COUNT },
			}),
		),
	)

	// pointing at page 11 reads the server's second page of fifty once
	await act(async () => harness.read().pagination.readAheadPage(10))
	await waitForHook(() => requestedScanPages.length === 1)
	expect(requestedScanPages).toEqual([1])

	// opening page 11 shows its five scans at once from that read
	await act(async () => harness.read().pagination.setPage(10))
	expect(harness.read().pagination.page).toBe(10)
	expect(harness.read().pageRows.map(({ id }) => id)).toEqual(["scan-50", "scan-51", "scan-52", "scan-53", "scan-54"])
	expect(requestedScanPages).toEqual([1])
	await harness.close()
})
