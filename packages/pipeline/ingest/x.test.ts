// the X ingester's test cases: its pure functions, and its requests against a stubbed fetch

import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { X_PARTIAL_READ_FALLBACK_MODE } from "@carlnotes/contracts/sources"
import { DAY_MS, MINUTE_MS } from "@carlnotes/contracts/time"
import * as sourceLastRead from "@carlnotes/db/sourceLastRead"
import { X_COST_PER_POST_READ, X_COST_PER_USER_READ } from "@carlnotes/models/budget"
import type { Source } from "./ingester"
import {
	mergeSearchResponses,
	readHandle,
	toRateLimitWaitMs,
	toResources,
	toSearchCost,
	toSearchParameters,
	toSnippet,
	toSourceHandle,
	toStartTime,
	XCreditsDepletedError,
	xIngester,
} from "./x"
import { XReadDeferred } from "./xRequest"

// one author, expanded the way recent search returns it
const AUTHOR = { id: "100", username: "someone" }

// a response of the given size by one author, each tweet distinct, so nothing dedupes away
function toSearchResponse(
	tweetCount: number,
	idPrefix: string,
): {
	data: { id: string; text: string; author_id: string }[]
	includes: { users: { id: string; username: string }[] }
} {
	const data = Array.from({ length: tweetCount }, (_unused, index) => ({
		id: `${idPrefix}${index}`,
		text: "tweet",
		author_id: AUTHOR.id,
	}))
	return { data, includes: { users: [AUTHOR] } }
}

// two distinct tweets plus a third repeating the first id, to exercise in-response dedupe
const DUPLICATE_TWEET_RESPONSE = {
	data: [
		{ id: "1", text: "first tweet", author_id: "10" },
		{ id: "2", text: "  ", author_id: "20" },
		{ id: "1", text: "dupe", author_id: "10" },
	],
	includes: {
		users: [
			{ id: "10", username: "Sama" },
			{ id: "20", username: "karpathy" },
		],
	},
}

// each tweet becomes one "read" Resource keyed by a url built from the expanded username and the id, deduped by url
test(`mergeSearchResponses maps tweets to deduped "read" Resources`, () => {
	const { resources } = mergeSearchResponses([DUPLICATE_TWEET_RESPONSE])
	expect(resources.map((resource) => resource.url)).toEqual([
		"https://x.com/Sama/status/1",
		"https://x.com/karpathy/status/2",
	])

	// every Resource is a "read" kind, and the title names the author
	expect(resources.every((resource) => resource.kind === "read")).toBe(true)
	expect(resources[0]?.title).toBe("@Sama on X")

	// the native snippet is the tweet text, and a tweet with only whitespace leaves the snippet null
	expect(resources[0]?.snippet).toBe("first tweet")
	expect(resources[1]?.snippet).toBeNull()
})

// a tweet with no id or no expanded author has no url to key on, so it is skipped instead of stored under a broken url
test("toResources skips a tweet missing its id or its author's username", () => {
	const resources = toResources({
		data: [
			{ text: "no id", author_id: AUTHOR.id },
			{ id: "3", text: "no author" },
			{ id: "4", text: "author not expanded", author_id: "999" },
		],
		includes: { users: [AUTHOR] },
	})
	expect(resources).toEqual([])
})

// a tweet X marks possibly sensitive never becomes a Resource, and an unmarked tweet does
test("toResources skips a possibly sensitive tweet", () => {
	const resources = toResources({
		data: [
			{ id: "4", text: "marked", author_id: AUTHOR.id, possibly_sensitive: true },
			{ id: "5", text: "unmarked", author_id: AUTHOR.id, possibly_sensitive: false },
		],
		includes: { users: [AUTHOR] },
	})
	expect(resources.map((resource) => resource.url)).toEqual(["https://x.com/someone/status/5"])
})

// a handle with nothing recent returns no data array at all
test("toResources reads a response with no data as no Resources", () => {
	expect(toResources({ meta: {} })).toEqual([])
})

// the handle goes straight into a query operator, so anything X would not resolve is rejected instead of sent
test("toSourceHandle takes a writable handle and rejects the rest", () => {
	expect(toSourceHandle({ handle: "sama" })).toBe("sama")
	expect(toSourceHandle({ handle: "  @Karpathy  " })).toBe("Karpathy")
	expect(toSourceHandle({ handle: "a_1" })).toBe("a_1")

	// too long, empty, spaced, punctuated, or absent altogether
	expect(toSourceHandle({ handle: "a".repeat(16) })).toBeNull()
	expect(toSourceHandle({ handle: "@" })).toBeNull()
	expect(toSourceHandle({ handle: "two words" })).toBeNull()
	expect(toSourceHandle({ handle: "from:sama OR x" })).toBeNull()
	expect(toSourceHandle({})).toBeNull()
	expect(toSourceHandle({ handle: 42 })).toBeNull()
})

// X rewrites every url into a t.co link, and review never fetches a tweet
test("toSnippet strips shortened links and drops a tweet that was only one", () => {
	expect(toSnippet("worth reading https://t.co/8B2G4GhOqU")).toBe("worth reading")
	expect(toSnippet("https://t.co/8B2G4GhOqU")).toBeNull()
	expect(toSnippet("https://t.co/aaa https://t.co/bbb")).toBeNull()
	expect(toSnippet("  ")).toBeNull()
	expect(toSnippet(undefined)).toBeNull()

	// a link that is not the shortener is part of what the tweet said, so it stays
	expect(toSnippet("see https://example.com/post")).toBe("see https://example.com/post")
})

// the ingester owns the retweet filter, the start time, the page size, and the fields it reads
test("toSearchParameters asks for one handle's original tweets from the start time", () => {
	const searchParameters = toSearchParameters("sama", "2026-12-19T12:00:00Z")
	expect(searchParameters.get("query")).toBe("from:sama -is:retweet")
	expect(searchParameters.get("start_time")).toBe("2026-12-19T12:00:00Z")
	expect(searchParameters.get("max_results")).toBe("100")
	expect(searchParameters.get("tweet.fields")).toBe("possibly_sensitive")
	expect(searchParameters.get("expansions")).toBe("author_id")
	expect(searchParameters.get("user.fields")).toBe("username")

	// the first page sends no cursor, and a later page sends the cursor of the page before it
	expect(searchParameters.has("next_token")).toBe(false)
	expect(toSearchParameters("sama", "2026-12-19T12:00:00Z", "b26v89c19zqg8o3f").get("next_token")).toBe(
		"b26v89c19zqg8o3f",
	)
})

// recent search refuses a start_time past seven days, so a Source that never read starts inside it, to the second
test("toStartTime starts a first read inside X's seven-day limit, with room for a rate-limit wait", () => {
	const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0, 500)
	const startTime = toStartTime(nowMs, null)
	expect(startTime).toBe("2026-12-13T12:20:10Z")

	// a retry after the longest wait, 15 minutes and 10 seconds later, still sends a start inside seven days
	const lookbackAfterWaitMs = nowMs + 15 * MINUTE_MS + 10_000 - Date.parse(startTime)
	expect(lookbackAfterWaitMs).toBeLessThan(7 * DAY_MS)
})

// a Source that read before starts a minute before its last read, so a post X billed on an earlier day is not read
// again and a post X's search had not reached yet is not missed
test("toStartTime starts a minute before the last read if it is inside the window", () => {
	const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0)
	expect(toStartTime(nowMs, new Date(Date.UTC(2026, 11, 19, 9, 30, 0)))).toBe("2026-12-19T09:29:00Z")

	// a last read older than the window starts from the window, and a start inside the last minute moves out of it
	expect(toStartTime(nowMs, new Date(Date.UTC(2026, 10, 1)))).toBe(toStartTime(nowMs, null))
	expect(toStartTime(nowMs + 30_000, new Date(nowMs + 20_000))).toBe("2026-12-20T11:59:20Z")
})

// a 429 waits until X's reset time, and a missing header gets the short fallback
test("toRateLimitWaitMs waits until the rate-limit reset", () => {
	const nowMs = 1_770_000_000_000
	expect(toRateLimitWaitMs(String(nowMs / 1000 + 60), nowMs)).toBe(61_000)
	expect(toRateLimitWaitMs(String(nowMs / 1000 - 60), nowMs)).toBe(0)
	expect(toRateLimitWaitMs(null, nowMs)).toBe(5000)
	expect(toRateLimitWaitMs("soon", nowMs)).toBe(5000)
})

// X bills every post a page returns, and an author once however many pages expand it
test("toSearchCost bills every post and each author once", () => {
	expect(toSearchCost([toSearchResponse(20, "a")])).toBeCloseTo(20 * X_COST_PER_POST_READ + X_COST_PER_USER_READ, 10)
	expect(toSearchCost([toSearchResponse(20, "a"), toSearchResponse(5, "b")])).toBeCloseTo(
		25 * X_COST_PER_POST_READ + X_COST_PER_USER_READ,
		10,
	)
})

// X bills per resource and nothing per request, so an empty page costs nothing
test("toSearchCost charges nothing for an empty page", () => {
	expect(toSearchCost([{ meta: {} }])).toBe(0)
})

// a tweet two pages both returned is one Resource, and every page's posts are still billed
test("mergeSearchResponses dedupes across responses and sums their cost", () => {
	const { resources, costDollars } = mergeSearchResponses([toSearchResponse(3, "a"), toSearchResponse(3, "a")])
	expect(resources).toHaveLength(3)
	expect(costDollars).toBeCloseTo(6 * X_COST_PER_POST_READ + X_COST_PER_USER_READ, 10)
})

// the requests the ingester sends, answered by a stubbed fetch. the Source never read before, and the failures these
// tests expect stay out of the test output
const originalBearerToken = Bun.env.X_API_BEARER_TOKEN
const fetchSpy = spyOn(globalThis, "fetch")
const lastReadSpy = spyOn(sourceLastRead, "loadSourceLastReadAt").mockResolvedValue(null)
const consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {})

// every test starts with a token
const TEST_BEARER_TOKEN = "test-token"
beforeEach(() => {
	Bun.env.X_API_BEARER_TOKEN = TEST_BEARER_TOKEN
})

// clear the stub after each test
afterEach(() => {
	fetchSpy.mockReset()
})

// restore the real fetch, the last read, the console, and the token after the file
afterAll(() => {
	fetchSpy.mockRestore()
	lastReadSpy.mockRestore()
	consoleErrorSpy.mockRestore()
	Bun.env.X_API_BEARER_TOKEN = originalBearerToken
})

// answer every request with the given function, typed as the fetch it replaces
function stubFetch(respond: () => Promise<Response>): void {
	fetchSpy.mockImplementation(respond as unknown as typeof fetch)
}

// an x Source naming one handle
const X_SOURCE = { id: "source-1", topicId: "topic-1", kind: "x", config: { handle: "someone" } } as unknown as Source

// a page that always offers another cursor, so only the page limit stops the reads
test("xIngester follows the cursor up to the page limit and sends the bearer token", async () => {
	let pageNumber = 0
	stubFetch(async () => {
		pageNumber += 1
		return Response.json({ ...toSearchResponse(2, `p${pageNumber}-`), meta: { next_token: `cursor-${pageNumber}` } })
	})

	// three pages of two tweets each, every one sent with the token and the cursor of the page before it
	const { resources, fallbackMode } = await xIngester(X_SOURCE)
	expect(fetchSpy).toHaveBeenCalledTimes(3)
	expect(resources).toHaveLength(6)
	expect(fallbackMode).toBeUndefined()
	const [thirdPageUrl, thirdPageInit] = fetchSpy.mock.calls[2] as [string, RequestInit]
	expect(new URL(thirdPageUrl).searchParams.get("next_token")).toBe("cursor-2")
	expect((thirdPageInit.headers as Record<string, string>).Authorization).toBe(`Bearer ${TEST_BEARER_TOKEN}`)
})

// spent credits fail the Source with their own error, and X's body stays out of what the Scan records
test("xIngester reports a 402 as spent credits", async () => {
	stubFetch(async () =>
		Response.json(
			{
				type: "https://api.x.com/2/problems/credits-depleted",
				title: "CreditsDepleted",
				detail: "Your Pay-Per-Use credit balance has reached zero.",
				billing_url: "https://console.x.com",
			},
			{ status: 402 },
		),
	)
	const ingest = xIngester(X_SOURCE)
	await expect(ingest).rejects.toBeInstanceOf(XCreditsDepletedError)
	await expect(ingest).rejects.not.toThrow("console.x.com")
})

// a missing account answers 200 with an errors array and no data
test("readHandle drops a handle X has no account for", async () => {
	stubFetch(async () =>
		Response.json({
			errors: [{ title: "Not Found Error", detail: "Could not find user with username: [zzznosuchacct]." }],
		}),
	)
	await expect(readHandle("zzznosuchacct")).rejects.toThrow("x has no account @zzznosuchacct")
})

// an account that has never posted is dropped, and one that has is confirmed
test("readHandle drops an account that has never posted", async () => {
	stubFetch(async () => Response.json({ data: { public_metrics: { tweet_count: 0 } } }))
	await expect(readHandle("dormant")).rejects.toThrow("has never posted")
	stubFetch(async () => Response.json({ data: { public_metrics: { tweet_count: 12 } } }))
	await expect(readHandle("active")).resolves.toBeUndefined()
})

// X already billed the first page's posts, so a failed second page keeps them instead of failing the Source
test("xIngester keeps the pages read before a later page fails", async () => {
	// the first page offers a cursor, and the second page fails
	let pageNumber = 0
	stubFetch(async () => {
		pageNumber += 1
		return pageNumber === 1
			? Response.json({ ...toSearchResponse(2, "p1-"), meta: { next_token: "cursor-1" } })
			: new Response("server error", { status: 503 })
	})

	// the first page's Resources and cost come back, marked as a partial read so the next Scan reads the window again
	const { resources, costDollars, fallbackMode } = await xIngester(X_SOURCE)
	expect(resources).toHaveLength(2)
	expect(costDollars).toBeCloseTo(2 * X_COST_PER_POST_READ + X_COST_PER_USER_READ, 10)
	expect(fallbackMode).toBe(X_PARTIAL_READ_FALLBACK_MODE)
})

// a page that names no cursor is the last one, so a quiet account costs one request
test("xIngester reads one page if X names no cursor", async () => {
	stubFetch(async () => Response.json(toSearchResponse(2, "q-")))
	const { resources } = await xIngester(X_SOURCE)
	expect(fetchSpy).toHaveBeenCalledTimes(1)
	expect(resources).toHaveLength(2)
})

// without a token nothing is requested, and a failed first page fails the Source with its status
test("xIngester fails the Source without a token or on a failed first page", async () => {
	// no token sends no request
	Bun.env.X_API_BEARER_TOKEN = ""
	await expect(xIngester(X_SOURCE)).rejects.toThrow("X_API_BEARER_TOKEN is not set")
	expect(fetchSpy).not.toHaveBeenCalled()

	// a failed first page names its status
	Bun.env.X_API_BEARER_TOKEN = TEST_BEARER_TOKEN
	stubFetch(async () => new Response("server error", { status: 503 }))
	await expect(xIngester(X_SOURCE)).rejects.toThrow("x recent search returned 503")
	expect(fetchSpy).toHaveBeenCalledTimes(1)
})

// a 429 whose reset time has passed is retried once at once, and a second 429 fails the Source
test("xIngester retries a rate-limited page once", async () => {
	// a reset time in the past and no spread wait nothing
	const randomSpy = spyOn(Math, "random").mockReturnValue(0)
	const pastResetSeconds = String(Math.floor(Date.now() / 1000) - 60)
	const toRateLimitedResponse = (): Response =>
		new Response("too many requests", { status: 429, headers: { "x-rate-limit-reset": pastResetSeconds } })

	// the retry succeeds
	let requestCount = 0
	stubFetch(async () => {
		requestCount += 1
		return requestCount === 1 ? toRateLimitedResponse() : Response.json(toSearchResponse(1, "r-"))
	})
	expect((await xIngester(X_SOURCE)).resources).toHaveLength(1)
	expect(fetchSpy).toHaveBeenCalledTimes(2)

	// a second 429 is not retried again
	fetchSpy.mockReset()
	stubFetch(async () => toRateLimitedResponse())
	await expect(xIngester(X_SOURCE)).rejects.toThrow("x recent search returned 429")
	expect(fetchSpy).toHaveBeenCalledTimes(2)
	randomSpy.mockRestore()
})

test("the workflow receives one long X reset with the original search window", async () => {
	// Return a reset a minute away on both attempts.
	const now = Date.now()
	const resetSeconds = Math.floor(now / 1000) + 60
	stubFetch(
		async () => new Response("limited", { status: 429, headers: { "x-rate-limit-reset": String(resetSeconds) } }),
	)
	const deferred = await xIngester(X_SOURCE, { deferXRetries: true }).catch((error: unknown) => error)
	if (!(deferred instanceof XReadDeferred)) {
		throw Error("Missing X reset")
	}
	// Keep the reset margin and spread. A second 429 must fail immediately.
	expect(deferred.retryAt).toBeGreaterThanOrEqual(resetSeconds * 1000 + 1000)
	expect(deferred.retryAt).toBeLessThan(resetSeconds * 1000 + 6100)
	const xRetry = { sourceId: X_SOURCE.id, ...deferred.search, retryAt: deferred.retryAt }
	await expect(xIngester(X_SOURCE, { xRetry })).rejects.toThrow("429")
	expect(fetchSpy).toHaveBeenCalledTimes(2)
	expect(fetchSpy.mock.calls[0]?.[0]).toEqual(fetchSpy.mock.calls[1]?.[0])
})

// only the first page waits out a rate limit, so a later 429 keeps the pages read instead of holding the Scan
test("xIngester does not wait out a rate limit on a later page", async () => {
	// the first page offers a cursor, and the second is limited until a minute from now
	const futureResetSeconds = String(Math.floor(Date.now() / 1000) + 60)
	let pageNumber = 0
	stubFetch(async () => {
		pageNumber += 1
		return pageNumber === 1
			? Response.json({ ...toSearchResponse(2, "p1-"), meta: { next_token: "cursor-1" } })
			: new Response("too many requests", { status: 429, headers: { "x-rate-limit-reset": futureResetSeconds } })
	})

	// the first page's Resources come back after two requests and no wait
	const { resources } = await xIngester(X_SOURCE)
	expect(resources).toHaveLength(2)
	expect(fetchSpy).toHaveBeenCalledTimes(2)
})

// stopping the Scan ends a rate-limit wait at once instead of after X's reset
test("xIngester stops waiting out a rate limit if the Scan is stopped", async () => {
	// the first page is limited until a minute from now, and the Scan is already stopped
	const futureResetSeconds = String(Math.floor(Date.now() / 1000) + 60)
	stubFetch(
		async () =>
			new Response("too many requests", { status: 429, headers: { "x-rate-limit-reset": futureResetSeconds } }),
	)
	const scanStopController = new AbortController()
	scanStopController.abort()

	// the wait throws at once, and no retry is sent
	await expect(xIngester(X_SOURCE, { stopSignal: scanStopController.signal })).rejects.toThrow()
	expect(fetchSpy).toHaveBeenCalledTimes(1)
})

// a Source that read before asks X only for what it posted since, so the page sends the last read as its start time
test("xIngester starts the search at the Source's last read", async () => {
	// the Source last read a day ago
	lastReadSpy.mockResolvedValueOnce(new Date(Date.now() - DAY_MS))
	stubFetch(async () => Response.json(toSearchResponse(1, "s-")))
	await xIngester(X_SOURCE)

	// the search starts a minute before that last read, the one for this Source in this Topic
	const [searchUrl] = fetchSpy.mock.calls[0] as [string]
	const startTime = new URL(searchUrl).searchParams.get("start_time") ?? ""
	expect(Math.abs(Date.parse(startTime) - (Date.now() - DAY_MS - MINUTE_MS))).toBeLessThan(5000)
	expect(lastReadSpy).toHaveBeenCalledWith({ topicId: "topic-1", sourceId: "source-1" })
})

// a handle check may not wait, so a 429 whose reset has passed still returns at once with no retry
test("readHandle does not retry a rate-limited lookup", async () => {
	const pastResetSeconds = String(Math.floor(Date.now() / 1000) - 60)
	stubFetch(
		async () => new Response("too many requests", { status: 429, headers: { "x-rate-limit-reset": pastResetSeconds } }),
	)
	await expect(readHandle("someone")).rejects.toThrow("429")
	expect(fetchSpy).toHaveBeenCalledTimes(1)
})
