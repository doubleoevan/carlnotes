// calendar client tests: a schedule write whose response body cannot be read, or that never reaches the server, ends
// as a failure, and a stale read is a conflict
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { stubFailingFetch, stubFetch } from "./fetchTestFixtures"
import { fetchRunningCalendarEntries, fetchScanCalendar, sendScheduleChange } from "./scanCalendarClient"

// put the real fetch and console back after each test, and keep the failures' logs out of the run
const realFetch = globalThis.fetch
beforeEach(() => {
	spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
	globalThis.fetch = realFetch
	mock.restore()
})

test("bound calendar status pages and discard partial results on failure", async () => {
	// Fetch ten full pages, never one request per Topic.
	const entries = Array.from({ length: 1000 }, (_, index) => ({ topicId: String(index), kind: "scan" as const }))
	const fetchPage = spyOn(globalThis, "fetch")
	for (let start = 0; start < entries.length; start += 100) {
		fetchPage.mockResolvedValueOnce(Response.json({ running: entries.slice(start, start + 100) }))
	}
	// Verify the client sends exactly the same bounded pages.
	expect(await fetchRunningCalendarEntries(entries)).toEqual(entries)
	expect(fetchPage).toHaveBeenCalledTimes(10)
	expect(fetchPage.mock.calls.every(([, init]) => JSON.parse(String(init?.body)).entries.length === 100)).toBeTrue()
	// Treat an unavailable page as unknown.
	fetchPage
		.mockResolvedValueOnce(Response.json({ running: [] }))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
	expect(await fetchRunningCalendarEntries(entries)).toBeNull()
	expect(fetchPage).toHaveBeenCalledTimes(12)
})

test("collect all history pages once and fail a partial read", async () => {
	// Send the full calendar first and only history on the continuation.
	const query = { from: "2026-12-07T00:00:00Z", to: "2026-12-14T00:00:00Z", followed: "true" as const }
	const entry = {
		id: "one",
		topicId: "tea",
		kind: "scan",
		state: "succeeded",
		startsAt: query.from,
		scanId: "one",
		scheduledSlotDate: null,
		scheduleChange: null,
	}
	const first = {
		entries: [entry],
		topics: [],
		scansLeftCount: 1,
		inspectionsLeftCount: 0,
		estimate: null,
		nextCursor: "second",
	}
	const fetchPage = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json(first))
		.mockResolvedValueOnce(Response.json({ entries: [{ ...entry, id: "two" }], nextCursor: null }))
	expect((await fetchScanCalendar(query))?.entries.map((row) => row.id)).toEqual(["one", "two"])

	// Keep the filter and reject a failed continuation.
	expect(String(fetchPage.mock.calls[1]?.[0])).toContain("cursor=second")
	expect(String(fetchPage.mock.calls[1]?.[0])).toContain("followed=true")
	fetchPage.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(new Response(null, { status: 503 }))
	expect(await fetchScanCalendar(query)).toBeNull()
})

test("keep the first page totals while collecting the remaining Topic cards", async () => {
	// Complete a range across two Topic pages.
	const query = { from: "2026-12-07T00:00:00Z", to: "2026-12-14T00:00:00Z" }
	const first = {
		entries: [],
		topics: [],
		scansLeftCount: 12,
		inspectionsLeftCount: 5,
		estimate: null,
		nextTopicCursor: "editable:tea",
	}
	const fetchPage = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json(first))
		.mockResolvedValueOnce(Response.json({ entries: [], topics: [], nextTopicCursor: null }))
	expect(await fetchScanCalendar(query)).toMatchObject({
		scansLeftCount: 12,
		inspectionsLeftCount: 5,
		nextTopicCursor: null,
	})
	expect(String(fetchPage.mock.calls[1]?.[0])).toContain("/scan-calendar/topics?")
})

// a skip of Friday's slot at schedule version 3
const skipFriday = (): ReturnType<typeof sendScheduleChange> =>
	sendScheduleChange("topic-1", { kind: "skip", scheduledSlotDate: "2026-12-11", scheduleVersion: 3 })

test("a saved write or a refusal whose body cannot be read is a failure", async () => {
	stubFetch(new Response("<html></html>", { status: 200 }))
	expect(await skipFriday()).toEqual({ status: "failed" })
	stubFetch(new Response("<html></html>", { status: 422 }))
	expect(await skipFriday()).toEqual({ status: "failed" })
})

test("a write that never reaches the server is a failure, and a stale read is a conflict", async () => {
	stubFailingFetch()
	expect(await skipFriday()).toEqual({ status: "failed" })
	stubFetch(Response.json({ error: "conflict" }, { status: 409 }))
	expect(await skipFriday()).toEqual({ status: "conflict" })
})
