import type { CardsPagePosition } from "@carlnotes/contracts/cardPages"
import type { SearchResultKind } from "@carlnotes/contracts/search"
import type { TopicKindFields } from "@carlnotes/contracts/topicKinds"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import { toShownCardSections, toShownTopicCards, toTopicFeedKindsQuery } from "../lib/searchResultKindCards"
import { type CardsPageRows, type ServerCardPages, toServerCardPages } from "./useServerPagedCards"

// the loaded topic cards and the position of their page, the query key of the section, and the request for a page of
// some topic kinds or of every kind
type TopicCardPagesOptions<Row> = {
	queryKey: readonly unknown[]
	rows: Row[]
	position: CardsPagePosition | undefined
	searchResultKinds: readonly SearchResultKind[]
	fetchPage: (page: number, topicFeedKindsQuery: string | undefined) => Promise<CardsPageRows<Row>>
}

/**
 * Returns a topic card section's cards of the kinds that the Filters menu keeps, and the server's pages of these cards.
 * Until the first page of the kept kinds has loaded, the section shows their cards of the page that it holds already.
 */
export function useTopicCardPages<Row extends TopicKindFields>({
	queryKey,
	rows,
	position,
	searchResultKinds,
	fetchPage,
}: TopicCardPagesOptions<Row>): { rows: Row[]; serverPages: ServerCardPages<Row> | undefined } {
	// choose the cards of the kept kinds. the server has more pages only if the page read holds one page of the section
	// topicFeedKindsQuery stays undefined for a section that keeps every kind
	const shownRows = useMemo(() => toShownTopicCards(rows, searchResultKinds), [rows, searchResultKinds])
	const everyTopicPages = toServerCardPages({
		queryKey,
		rows,
		position,
		fetchPage: (page) => fetchPage(page, undefined),
	})
	const topicFeedKindsQuery = everyTopicPages ? toTopicFeedKindsQuery(searchResultKinds) : undefined

	// the first page of the kept kinds, read apart from the page read
	const { data: keptTopicKindsPage } = useQuery({
		queryKey: [...queryKey, topicFeedKindsQuery, "first-page"],
		queryFn: () => fetchPage(0, topicFeedKindsQuery),
		enabled: topicFeedKindsQuery !== undefined,
	})

	return toTopicCardPages({
		queryKey,
		rows,
		shownRows,
		everyTopicPages,
		searchResultKinds,
		topicFeedKindsQuery,
		keptTopicKindsPage,
		fetchPage,
	})
}

// shownRows are the section's cards of the kept kinds. everyTopicPages is undefined if the page read holds every card
// topicFeedKindsQuery names the kept kinds, and keptTopicKindsPage is the first page of these kinds once it has loaded
type TopicCardPagesParts<Row> = Omit<TopicCardPagesOptions<Row>, "position"> & {
	shownRows: Row[]
	everyTopicPages: ServerCardPages<Row> | undefined
	topicFeedKindsQuery: string | undefined
	keptTopicKindsPage: CardsPageRows<Row> | undefined
}

/**
 * Returns a topic card section's cards and the server's pages, from what useTopicCardPages has read.
 */
export function toTopicCardPages<Row>({
	queryKey,
	rows,
	shownRows,
	everyTopicPages,
	searchResultKinds,
	topicFeedKindsQuery,
	keptTopicKindsPage,
	fetchPage,
}: TopicCardPagesParts<Row>): { rows: Row[]; serverPages: ServerCardPages<Row> | undefined } {
	// page the cards in the client if the page read holds every card, or if the filters leave out every kind
	if (!everyTopicPages || !toShownCardSections(searchResultKinds).isTopicCardsShown) {
		return { rows: shownRows, serverPages: undefined }
	}

	// read the pages of every topic if every kind is kept, starting at the page that the page read holds
	if (!topicFeedKindsQuery) {
		return { rows, serverPages: everyTopicPages }
	}

	// read the pages of the kept kinds, starting at the first page once that page has loaded
	const loadedPage = keptTopicKindsPage
		? { ...keptTopicKindsPage, page: 0 }
		: { rows: shownRows, page: 0, totalCount: shownRows.length }
	return {
		rows: loadedPage.rows,
		serverPages: {
			queryKey: [...queryKey, topicFeedKindsQuery],
			loadedPage,
			fetchPage: (page) => fetchPage(page, topicFeedKindsQuery),
		},
	}
}
