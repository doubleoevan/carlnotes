// tests that a paged section of topic cards reads its later pages from the server
// with some Topic kinds kept, the section shows the cards and reads the pages of those kinds
import { expect, test } from "bun:test"
import type { TopicCard } from "@carlnotes/contracts/home"
import type { SearchResultKind } from "@carlnotes/contracts/search"
import { TOPIC_FEED_KINDS } from "@carlnotes/contracts/topics"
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

// returns the section's cards and pages for the kept kinds, and records each read of a later page
// keptTopicKindsPage is the first page of the kept kinds, or undefined until that page has loaded
function toCardPages(
	searchResultKinds: SearchResultKind[],
	topicFeedKindsQuery?: string,
	keptTopicKindsPage?: KindCard[],
): ReturnType<typeof toTopicCardPages<KindCard>> & { fetchedPages: [number, string | undefined][] } {
	// the reads of later pages, recorded
	const fetchedPages: [number, string | undefined][] = []
	const fetchPage = async (
		page: number,
		fetchedTopicFeedKinds: string | undefined,
	): Promise<CardsPageRows<KindCard>> => {
		fetchedPages.push([page, fetchedTopicFeedKinds])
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
		topicFeedKindsQuery,
		keptTopicKindsPage: keptTopicKindsPage && { rows: keptTopicKindsPage, totalCount: 4 },
		fetchPage,
	})
	return { ...cardPages, fetchedPages }
}

test("a section with every topic kind kept reads every topic's pages from the page read's page", async () => {
	const { rows: shownCards, serverPages, fetchedPages } = toCardPages([...TOPIC_FEED_KINDS])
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

test("a section whose topic kinds are all left out shows no cards and reads no page", () => {
	const { rows: shownCards, serverPages } = toCardPages(["podcastEpisodes"])
	expect(shownCards).toEqual([])
	expect(serverPages).toBeUndefined()
})
