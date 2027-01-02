// mcp read test: pages, cursors, the tool caller's finding shape, and the bound-topic rule
import { expect, test } from "bun:test"
import type { TopicFinding } from "@carlnotes/contracts/findings"
import { TOPIC_FINDINGS_READ_LIMIT } from "../topic/findings"
import { toMcpFinding } from "./findingResults"
import {
	CONNECT_ACCOUNT_TEXT,
	fromCursor,
	MCP_PAGE_MAX_CHARS,
	MCP_PAGE_SIZE,
	packPage,
	packPageFromWindow,
	toCursor,
	toToolTopicId,
} from "./results"

// a topic finding with an explanation of the given length
function topicFinding(index: number, explanationChars = 40): TopicFinding {
	return {
		findingId: `finding-${index}`,
		scanId: "scan-1",
		resourceId: `resource-${index}`,
		url: `https://example.test/${index}`,
		resourceKind: "read",
		title: `Finding ${index}`,
		source: "example.test",
		faviconPath: null,
		publishedAt: "2026-09-01T00:00:00.000Z",
		fetchedAt: "2026-09-02T00:00:00.000Z",
		relevanceScore: 0.9,
		relevanceExplanation: "x".repeat(explanationChars),
		viewCount: 0,
		rating: null,
		isConsumed: index === 1,
		isBookmarked: false,
		teamBookmarks: [],
	}
}

// a page holds whole entries up to its budget and returns the cursor for the rest
test("a page packs whole items under the character budget and continues with a cursor", () => {
	const items = [1, 2, 3, 4].map((index) => ({ index, text: "y".repeat(100) }))
	const itemChars = JSON.stringify(items[0]).length
	const packedPage = packPage(items, 0, itemChars * 2 + 1, 20)
	expect(packedPage.items.map((item) => item.index)).toEqual([1, 2])
	expect(packedPage.nextCursor).not.toBeNull()

	// follow the cursor to the rest, which has no cursor of its own
	const nextPage = packPage(items, fromCursor(packedPage.nextCursor), itemChars * 2 + 1, 20)
	expect(nextPage.items.map((item) => item.index)).toEqual([3, 4])
	expect(nextPage.nextCursor).toBeNull()
})

// an entry larger than the budget still goes out whole, on its own page
test("a page always holds at least one item and never cuts it", () => {
	const items = [1, 2].map((index) =>
		toMcpFinding({ kind: "visitor", clientName: "test-app" }, topicFinding(index, MCP_PAGE_MAX_CHARS + 1)),
	)
	const packedPage = packPageFromWindow(items, { offset: 0 })
	expect(packedPage.items).toEqual(items.slice(0, 1))
	expect(JSON.stringify(packedPage).length).toBeGreaterThan(MCP_PAGE_MAX_CHARS)
	expect(packedPage.nextCursor).toBe(toCursor(1))

	// continue to the final whole finding
	const lastPage = packPageFromWindow(items.slice(1), { offset: fromCursor(packedPage.nextCursor) })
	expect(lastPage.items).toEqual(items.slice(1))
	expect(lastPage.nextCursor).toBeNull()
})

// the count limit ends a page the same way the character budget does
test("a page stops at the item limit", () => {
	const items = [1, 2, 3].map((index) => ({ index }))
	const packedPage = packPage(items, 0, 100_000, 2)
	expect(packedPage.items.length).toBe(2)
	expect(fromCursor(packedPage.nextCursor)).toBe(2)
})

// a feed longer than the topic page's read limit pages to its last finding, reading one window from each cursor,
// whether a page ends at the item limit or at the character budget
test("a feed past the read limit pages to its end by windows", () => {
	const feed = Array.from({ length: TOPIC_FINDINGS_READ_LIMIT + 45 }, (_, index) =>
		toMcpFinding({ kind: "visitor", clientName: "test-app" }, topicFinding(index, index % 7 === 0 ? 6000 : 40)),
	)
	const pagedFindingIds: string[] = []
	let cursor: string | null = null

	// follow each cursor, reading one finding more than fits on a page from its offset, as the feed read does
	do {
		const offset = fromCursor(cursor)
		const windowPage = packPageFromWindow(feed.slice(offset, offset + MCP_PAGE_SIZE + 1), { offset })
		pagedFindingIds.push(...windowPage.items.map((finding) => finding.findingId))
		cursor = windowPage.nextCursor
	} while (cursor)

	// every finding, once each, in order
	expect(pagedFindingIds).toEqual(feed.map((finding) => finding.findingId))
})

// a cursor round-trips its offset. null, garbage, or a negative one reads as the start
test("a cursor round-trips and garbage reads as the start", () => {
	expect(fromCursor(toCursor(17))).toBe(17)
	expect(fromCursor(null)).toBe(0)
	expect(fromCursor("not a cursor")).toBe(0)
	expect(fromCursor(toCursor(-3))).toBe(0)
})

// a visitor's finding has no per-user field, and a user's has its consumed and bookmark times
test("a visitor's finding has no per-user fields and a user's has them", () => {
	const visitorFinding = toMcpFinding({ kind: "visitor", clientName: "test-app" }, topicFinding(1))
	expect("isConsumed" in visitorFinding).toBe(false)
	expect("isBookmarked" in visitorFinding).toBe(false)
	expect(visitorFinding.relevanceExplanation).toBe("x".repeat(40))

	// read the same finding as a user
	const userFinding = toMcpFinding(
		{ kind: "user", userId: "user-1", plan: "free", clientName: "test-app", clientId: "test-client" },
		topicFinding(1),
	)
	expect(userFinding.isConsumed).toBe(true)
	expect(userFinding.isBookmarked).toBe(false)
})

// a topic-bound server returns its topic, fills a missing argument, and rejects a different one
test("the bound topic rule fills, allows, and rejects", () => {
	expect(toToolTopicId("topic-a", null)).toEqual({ topicId: "topic-a" })
	expect(toToolTopicId("topic-a", "topic-a")).toEqual({ topicId: "topic-a" })
	expect("rejection" in toToolTopicId("topic-a", "topic-b")).toBe(true)

	// the unbound server needs the argument
	expect(toToolTopicId(null, "topic-b")).toEqual({ topicId: "topic-b" })
	expect("rejection" in toToolTopicId(null, null)).toBe(true)
})

// the visitor result for an account-only tool asks for an account and says what works without one
test("the connect text asks for an account and names what works without one", () => {
	expect(CONNECT_ACCOUNT_TEXT).toContain("connected CarlNotes account")
	expect(CONNECT_ACCOUNT_TEXT).toContain("without one")
})
