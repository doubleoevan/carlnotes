// a topic card section the server pages reads its other pages, and with one topic kind kept it shows that kind's
// cards, reading that kind's pages
import { expect, test } from "bun:test"
import type { TopicCard } from "@carlnotes/contracts/home"
import type { SearchResultKind } from "@carlnotes/contracts/search"
import type { TopicFeedKind } from "@carlnotes/contracts/topics"
import { toShownTopicCards } from "../lib/searchResultKindCards"
import { type CardsPageRows, toServerCardPages } from "./useServerPagedCards"
import { toTopicCardPages } from "./useTopicCardPages"

// a topic card of an inspection kind, or of a topic that runs scans
type KindCard = Pick<TopicCard, "id" | "inspectionKind">

// the first six cards of a section of eight, every other one an inspection
const FIRST_PAGE_CARDS: KindCard[] = Array.from({ length: 6 }, (_, i) => ({
	id: String(i),
	inspectionKind: i % 2 ? "performance" : null,
}))

// the section's cards and pages for the kept kinds, with the kept kind's first page if it has landed, and the reads
// of later pages the pages send
function toCardPages(
	searchResultKinds: SearchResultKind[],
	topicKind?: TopicFeedKind,
	topicKindPage?: KindCard[],
): ReturnType<typeof toTopicCardPages<KindCard>> & { fetchedPages: [number, TopicFeedKind | undefined][] } {
	// the reads of later pages, recorded
	const fetchedPages: [number, TopicFeedKind | undefined][] = []
	const fetchPage = async (
		page: number,
		fetchedTopicKind: TopicFeedKind | undefined,
	): Promise<CardsPageRows<KindCard>> => {
		fetchedPages.push([page, fetchedTopicKind])
		return { rows: [], totalCount: 8 }
	}

	// the section's pages from a page read that holds its first page of eight cards
	const queryKey = ["team-topic-cards", "team-1"]
	const cardPages = toTopicCardPages<KindCard>({
		queryKey,
		rows: FIRST_PAGE_CARDS,
		shownRows: toShownTopicCards(FIRST_PAGE_CARDS, searchResultKinds),
		everyTopicPages: toServerCardPages({
			queryKey,
			rows: FIRST_PAGE_CARDS,
			position: { page: 0, totalCount: 8 },
			fetchPage: (page) => fetchPage(page, undefined),
		}),
		searchResultKinds,
		topicKind,
		topicKindPage: topicKindPage && { rows: topicKindPage, totalCount: 4 },
		fetchPage,
	})
	return { ...cardPages, fetchedPages }
}

test("a section with both topic kinds kept reads every topic's pages from the page read's page", async () => {
	const { rows: shownCards, serverPages, fetchedPages } = toCardPages(["topics", "inspections"])
	expect(shownCards).toBe(FIRST_PAGE_CARDS)
	expect(serverPages?.loadedPage).toEqual({ rows: FIRST_PAGE_CARDS, page: 0, totalCount: 8 })
	await serverPages?.fetchPage(1)
	expect(fetchedPages).toEqual([[1, undefined]])
})

test("with one topic kind kept, its cards show until its own first page lands, then that page and its pages", async () => {
	// before the kind's first page lands, the page read's cards of that kind
	const cardPagesBeforeKindPage = toCardPages(["inspections"], "inspections")
	expect(cardPagesBeforeKindPage.rows.map((card) => card.id)).toEqual(["1", "3", "5"])
	expect(cardPagesBeforeKindPage.serverPages?.loadedPage.totalCount).toBe(3)

	// once it lands, the kind's first page and its count, and a later page of that kind alone
	const inspectionKindPage = [
		...FIRST_PAGE_CARDS.filter((card) => card.inspectionKind),
		{ id: "7", inspectionKind: "performance" },
	] as KindCard[]
	const cardPagesWithKindPage = toCardPages(["inspections"], "inspections", inspectionKindPage)
	expect(cardPagesWithKindPage.rows).toBe(inspectionKindPage)
	expect(cardPagesWithKindPage.serverPages?.loadedPage).toEqual({ rows: inspectionKindPage, page: 0, totalCount: 4 })
	await cardPagesWithKindPage.serverPages?.fetchPage(1)
	expect(cardPagesWithKindPage.fetchedPages).toEqual([[1, "inspections"]])
})

test("a section whose topic kinds are both left out shows no cards and reads no page", () => {
	const { rows: shownCards, serverPages } = toCardPages(["podcastEpisodes"])
	expect(shownCards).toEqual([])
	expect(serverPages).toBeUndefined()
})
