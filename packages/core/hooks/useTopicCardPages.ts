import type { CardsPagePosition } from "@carlnotes/contracts/cardPages"
import type { TopicCard } from "@carlnotes/contracts/home"
import type { SearchResultKind } from "@carlnotes/contracts/search"
import type { TopicFeedKind } from "@carlnotes/contracts/topics"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import { toKeptTopicFeedKind, toShownCardSections, toShownTopicCards } from "../lib/searchResultKindCards"
import { type CardsPageRows, type ServerCardPages, toServerCardPages } from "./useServerPagedCards"

// a page read's topic cards, where its page sits, the key that names the section's pages, and the read of a page of
// one topic kind, or of every kind
type TopicCardPagesOptions<Row> = {
	queryKey: readonly unknown[]
	rows: Row[]
	position: CardsPagePosition | undefined
	searchResultKinds: readonly SearchResultKind[]
	fetchPage: (page: number, topicKind: TopicFeedKind | undefined) => Promise<CardsPageRows<Row>>
}

/**
 * Returns a topic card section's cards of the kinds the Filters menu keeps, and the server's pages of a section whose
 * page read holds one page of them. With one kind kept, the first page of that kind is read apart from the page read,
 * and until it lands the page read's first page shows with its cards of the other kind left out.
 */
export function useTopicCardPages<Row extends Pick<TopicCard, "inspectionKind">>({
	queryKey,
	rows,
	position,
	searchResultKinds,
	fetchPage,
}: TopicCardPagesOptions<Row>): { rows: Row[]; serverPages: ServerCardPages<Row> | undefined } {
	// the cards of the kept kinds, the server's pages of every topic if the page read holds one page of the section, and
	// the one kind kept of such a section
	const shownRows = useMemo(() => toShownTopicCards(rows, searchResultKinds), [rows, searchResultKinds])
	const everyTopicPages = toServerCardPages({
		queryKey,
		rows,
		position,
		fetchPage: (page) => fetchPage(page, undefined),
	})
	const topicKind = everyTopicPages ? toKeptTopicFeedKind(searchResultKinds) : undefined

	// the first page of the one kind kept, read apart from the page read
	const { data: topicKindPage } = useQuery({
		queryKey: [...queryKey, topicKind, "first-page"],
		queryFn: () => fetchPage(0, topicKind),
		enabled: topicKind !== undefined,
	})

	return toTopicCardPages({
		queryKey,
		rows,
		shownRows,
		everyTopicPages,
		searchResultKinds,
		topicKind,
		topicKindPage,
		fetchPage,
	})
}

// a section's cards of the kept kinds, the server's pages of every topic if the page read holds one page of the
// section, the one kind kept of such a section, and that kind's first page once it lands
type TopicCardPagesParts<Row> = Omit<TopicCardPagesOptions<Row>, "position"> & {
	shownRows: Row[]
	everyTopicPages: ServerCardPages<Row> | undefined
	topicKind: TopicFeedKind | undefined
	topicKindPage: CardsPageRows<Row> | undefined
}

/**
 * Returns a topic card section's cards and the server's pages, as useTopicCardPages does, from the cards of the kept
 * kinds, the server's pages of every topic, the one kind kept, and that kind's first page once it lands.
 */
export function toTopicCardPages<Row>({
	queryKey,
	rows,
	shownRows,
	everyTopicPages,
	searchResultKinds,
	topicKind,
	topicKindPage,
	fetchPage,
}: TopicCardPagesParts<Row>): { rows: Row[]; serverPages: ServerCardPages<Row> | undefined } {
	// a section the page read holds whole, or whose kinds are both left out, pages its cards by itself
	if (!everyTopicPages || !toShownCardSections(searchResultKinds).isTopicCardsShown) {
		return { rows: shownRows, serverPages: undefined }
	}

	// with both kinds kept, the server's pages of every topic, starting at the page the page read holds
	if (!topicKind) {
		return { rows, serverPages: everyTopicPages }
	}

	// with one kind kept, its pages, starting at its first page once that lands
	const loadedPage = topicKindPage
		? { ...topicKindPage, page: 0 }
		: { rows: shownRows, page: 0, totalCount: shownRows.length }
	return {
		rows: loadedPage.rows,
		serverPages: { queryKey: [...queryKey, topicKind], loadedPage, fetchPage: (page) => fetchPage(page, topicKind) },
	}
}
