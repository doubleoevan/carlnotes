// the X ingester

import { setTimeout as sleep } from "node:timers/promises"
import { X_HANDLE_PATTERN, X_PARTIAL_READ_FALLBACK_MODE } from "@carlnotes/contracts/sources"
import { DAY_MS, MINUTE_MS } from "@carlnotes/contracts/time"
import { loadSourceLastReadAt } from "@carlnotes/db/sourceLastRead"
import { X_COST_PER_POST_READ, X_COST_PER_USER_READ } from "@carlnotes/models/budget"
import { FetchStatusError } from "@carlnotes/server/publicFetch"
import type { IngestContext, IngestResult, NewResource, Source, SourceIngester } from "./ingester"

// how far back a query looks at most. a Scan wants the current conversation, and an unbounded window spends reads on
// stale posts. a Source that read before starts from its last read instead, because X bills a post again on another day
const RECENCY_WINDOW_MS = 7 * DAY_MS

// how far before the last read a search starts. X's search ends about thirty seconds before its request, so a Scan that
// asked X right after it started may have missed the posts just before its start
const LAST_READ_OVERLAP_MS = MINUTE_MS

// one page holds X's largest page size, and a Scan follows the pagination cursor for at most this many pages.
// X bills every post a page returns, so the page limit is what bounds one Source's spend in one Scan
const SEARCH_PAGE_SIZE = 100
const MAX_SEARCH_PAGES = 3
export const MAX_TWEETS_PER_SOURCE = SEARCH_PAGE_SIZE * MAX_SEARCH_PAGES

// how long one search page may run before it aborts. a handle check runs inside an api request under an eight-second
// limit, so its lookup aborts sooner
const SEARCH_TIMEOUT_MS = 10_000
const USER_LOOKUP_TIMEOUT_MS = 7000

// the longest wait before the one retry of a rate-limited first page, X's whole fifteen-minute window. a later page and
// a handle check are not retried
const MAX_RATE_LIMIT_WAIT_MS = 15 * MINUTE_MS + 5000

// the wait if a 429 names no reset time, and the margin past a named reset time. the spread keeps the Scans that X
// limited at once from retrying in the same second
const RATE_LIMIT_FALLBACK_WAIT_MS = 5000
const RATE_LIMIT_RESET_MARGIN_MS = 1000
const RATE_LIMIT_RETRY_SPREAD_MS = 5000

// recent search refuses a start_time older than seven days. every page sends the start_time the Scan began with, so
// the margin covers the longest rate-limit wait and the page requests after it
const SEARCH_WINDOW_LIMIT_MS = 7 * DAY_MS
const START_TIME_MARGIN_MS = MAX_RATE_LIMIT_WAIT_MS + RATE_LIMIT_RETRY_SPREAD_MS + 5 * MINUTE_MS

// the shortened links X rewrites every url into. they say nothing on their own, so they come out of the snippet
const SHORTENED_LINK_PATTERN = /https:\/\/t\.co\/\w+/g

// the X API v2 endpoints, billed per resource returned
const RECENT_SEARCH_ENDPOINT = "https://api.x.com/2/tweets/search/recent"
const USER_LOOKUP_ENDPOINT = "https://api.x.com/2/users/by/username"

/**
 * The error a 402 from X becomes: the operator's pay-per-use credits are spent, so no X request can run until someone
 * adds credits.
 */
export class XCreditsDepletedError extends Error {
	constructor() {
		super("x api credits are depleted, so no x request can run until credits are added")
		this.name = "XCreditsDepletedError"
	}
}

// read one handle's recent tweets as Resources. an x Source names the account to follow
export const xIngester: SourceIngester = async (source: Source, ingestContext?: IngestContext) => {
	// the handle is required
	const handle = toSourceHandle(source.config)
	if (!handle) {
		throw new Error(`x source ${source.id} has no valid config.handle`)
	}

	// that account's tweets since its last read, up to the page limit
	const lastReadAt = await loadSourceLastReadAt({ topicId: source.topicId, sourceId: source.id })
	const { searchResponses, isPartialRead } = await runSearchPages({
		handle,
		lastReadAt,
		stopSignal: ingestContext?.stopSignal,
	})

	// a read that a later page cut short is not a last read, so the next Scan reads the same window again
	const ingestResult = mergeSearchResponses(searchResponses)
	return isPartialRead ? { ...ingestResult, fallbackMode: X_PARTIAL_READ_FALLBACK_MODE } : ingestResult
}

/**
 * The handle an x Source follows, or null if the config names none that X would accept.
 * A leading @ is how people write a handle, so it is dropped.
 */
export function toSourceHandle(config: Record<string, unknown>): string | null {
	const configuredHandle = config.handle
	if (typeof configuredHandle !== "string") {
		return null
	}

	// the cleaned handle only counts if X would resolve it. it goes straight into a query operator
	const handle = configuredHandle.trim().replace(/^@/, "")
	return X_HANDLE_PATTERN.test(handle) ? handle : null
}

/**
 * Confirms that X knows the handle and that the account has posted. A rejected request throws a FetchStatusError, and
 * spent credits throw an XCreditsDepletedError.
 */
export async function readHandle(handle: string): Promise<void> {
	// a handle X would never resolve is invented, whatever X would say about it
	const username = toSourceHandle({ handle })
	if (!username) {
		throw new Error(`x handle ${handle} is not a handle X could resolve`)
	}

	// look the account up instead of reading its tweets, so an account that posts rarely still confirms
	const userLookupUrl = `${USER_LOOKUP_ENDPOINT}/${encodeURIComponent(username)}?user.fields=public_metrics`
	const response = await requestX(userLookupUrl, { maxRateLimitWaitMs: 0, timeoutMs: USER_LOOKUP_TIMEOUT_MS })

	// a rejected request throws with its status
	if (!response.ok) {
		throw new FetchStatusError(USER_LOOKUP_ENDPOINT, response.status)
	}

	// X returns 200 for a missing or suspended account too, with an errors array and no data, so the body decides
	const userLookup = (await response.json()) as UserLookupResponse
	if (!userLookup.data) {
		throw new Error(`x has no account @${username}: ${userLookup.errors?.[0]?.detail ?? "no user in the response"}`)
	}

	// a handle a model invented often matches a real but dormant account that someone registered and left.
	// the field is tweet_count in X's responses and post_count in its newer schema, so either one counts
	const publicMetrics = userLookup.data.public_metrics
	if ((publicMetrics?.tweet_count ?? publicMetrics?.post_count) === 0) {
		throw new Error(`x account @${username} has never posted`)
	}
}

// the fields this ingester reads from a user lookup response
type UserLookupResponse = {
	data?: { public_metrics?: { tweet_count?: number; post_count?: number } }
	errors?: { detail?: string }[]
}

// the fields this ingester reads from a recent search response. X marks sensitivity on each post, and the author's
// username arrives in the expanded users, keyed by the post's author_id
type SearchResponse = {
	data?: { id?: string; text?: string; author_id?: string; possibly_sensitive?: boolean }[]
	includes?: { users?: { id?: string; username?: string }[] }
	meta?: { next_token?: string }
}

/**
 * The recent search parameters for one page of a handle's tweets: no retweets, only the tweets from the start time on,
 * and the cursor of the page before it. A retweet duplicates a tweet the account's own timeline already returns, so
 * reading it is spending money on nothing.
 */
export function toSearchParameters(handle: string, startTime: string, nextToken?: string): URLSearchParams {
	const searchParameters = new URLSearchParams({
		query: `from:${handle} -is:retweet`,
		start_time: startTime,
		max_results: String(SEARCH_PAGE_SIZE),
		"tweet.fields": "possibly_sensitive",
		expansions: "author_id",
		"user.fields": "username",
	})

	// the first page has no cursor
	if (nextToken) {
		searchParameters.set("next_token", nextToken)
	}
	return searchParameters
}

/**
 * The oldest time a query reads from: a minute before the Source's last read, or the recency window if that is later or
 * the Source never read, clamped inside the seven days recent search allows. X takes the time to the second, so the milliseconds are
 * dropped.
 */
export function toStartTime(nowMs: number, lastReadAt: Date | null): string {
	// the window's oldest start, or a minute before the last read if that is later. X refuses a start inside the last
	// minute, because the start must come before the search's end time of about thirty seconds ago
	const lookbackMs = Math.min(RECENCY_WINDOW_MS, SEARCH_WINDOW_LIMIT_MS - START_TIME_MARGIN_MS)
	const lastReadStartMs = lastReadAt ? lastReadAt.getTime() - LAST_READ_OVERLAP_MS : 0
	const startMs = Math.min(Math.max(nowMs - lookbackMs, lastReadStartMs), nowMs - MINUTE_MS)
	return new Date(startMs).toISOString().replace(/\.\d{3}Z$/, "Z")
}

/**
 * How long to wait out a 429 before the retry, from X's x-rate-limit-reset header in epoch seconds, before the spread.
 */
export function toRateLimitWaitMs(resetHeader: string | null, nowMs: number): number {
	// a missing or unreadable header gets the short fallback wait
	const resetSeconds = Number(resetHeader)
	if (!resetHeader || !Number.isFinite(resetSeconds)) {
		return RATE_LIMIT_FALLBACK_WAIT_MS
	}
	return Math.max(resetSeconds * 1000 - nowMs + RATE_LIMIT_RESET_MARGIN_MS, 0)
}

/**
 * The Resources and the cost across every response, deduped by url.
 */
export function mergeSearchResponses(responses: SearchResponse[]): IngestResult {
	// collect the Resources, keeping the first seen per url
	const resourceByUrl = new Map<string, NewResource>()
	for (const response of responses) {
		for (const resource of toResources(response)) {
			if (!resourceByUrl.has(resource.url)) {
				resourceByUrl.set(resource.url, resource)
			}
		}
	}

	// the deduped Resources and what their reads cost
	return { resources: [...resourceByUrl.values()], costDollars: toSearchCost(responses) }
}

/**
 * The "read" Resources in one recent search response, one per tweet at its canonical url. A tweet X marks possibly
 * sensitive is skipped.
 */
export function toResources(response: SearchResponse): NewResource[] {
	// the author's username for each author_id, from the expanded users
	const usernameById = new Map<string, string>()
	for (const user of response.includes?.users ?? []) {
		if (user.id && user.username) {
			usernameById.set(user.id, user.username)
		}
	}

	// one Resource per tweet that has a url to key on
	const resources: NewResource[] = []
	for (const tweet of response.data ?? []) {
		// a tweet missing its id or its author's username has no url to key on, and a null url would break the batch
		// insert. a possibly sensitive tweet is skipped too
		const authorUsername = tweet.author_id ? usernameById.get(tweet.author_id) : undefined
		if (!tweet.id || !authorUsername || tweet.possibly_sensitive) {
			continue
		}

		// the url is built from the username and the id
		resources.push({
			url: `https://x.com/${authorUsername}/status/${tweet.id}`,
			title: `@${authorUsername} on X`,
			kind: "read",
			snippet: toSnippet(tweet.text),
			contentHash: null,
		})
	}
	return resources
}

/**
 * A tweet's text as the Resource's snippet, with the shortened links stripped out.
 * A tweet that was only a link leaves nothing to score, so it reads as no snippet instead of as a bare url.
 */
export function toSnippet(text: string | undefined): string | null {
	return text?.replace(SHORTENED_LINK_PATTERN, "").trim() || null
}

/**
 * What a Scan's search pages cost. X bills each post a page returns, each expanded user once a UTC day however many
 * pages repeat it, and nothing per request, so an empty page costs nothing.
 */
export function toSearchCost(responses: SearchResponse[]): number {
	// every post on every page, and each author once
	const postCount = responses.reduce((count, response) => count + (response.data?.length ?? 0), 0)
	const userIds = new Set(
		responses.flatMap((response) => (response.includes?.users ?? []).flatMap((user) => (user.id ? [user.id] : []))),
	)
	return postCount * X_COST_PER_POST_READ + userIds.size * X_COST_PER_USER_READ
}

// the handle to read, when the Source last read, and the Scan's stop signal
type SearchPagesOptions = { handle: string; lastReadAt: Date | null; stopSignal?: AbortSignal }

// the pages a search read, and whether a later page's failure cut it short
type SearchPagesResult = { searchResponses: SearchResponse[]; isPartialRead: boolean }

// read the handle's pages one at a time, following the cursor up to the page limit, until the Scan is stopped
async function runSearchPages({ handle, lastReadAt, stopSignal }: SearchPagesOptions): Promise<SearchPagesResult> {
	// this ingest runs as a Temporal activity, so reading the clock here is fine. every page shares one start_time
	const startTime = toStartTime(Date.now(), lastReadAt)

	// the first page's failure fails the Source, so the Scan records why. only the first page waits out a rate limit,
	// so one Source's waits stay inside the ingest timeout
	const searchResponses = [
		await runSearch({ handle, startTime, maxRateLimitWaitMs: MAX_RATE_LIMIT_WAIT_MS, stopSignal }),
	]

	// a later page's failure keeps the pages already read, whose posts X has already billed
	let nextToken = searchResponses[0]?.meta?.next_token
	while (nextToken && searchResponses.length < MAX_SEARCH_PAGES && !stopSignal?.aborted) {
		// read the next page and take its cursor, or log the failure and stop with the pages read so far
		try {
			const searchResponse = await runSearch({ handle, startTime, nextToken, maxRateLimitWaitMs: 0, stopSignal })
			searchResponses.push(searchResponse)
			nextToken = searchResponse.meta?.next_token
		} catch (error) {
			// the Source still returns the pages read so far
			console.error(`x search page ${searchResponses.length + 1} for @${handle} failed`, error)
			return { searchResponses, isPartialRead: true }
		}
	}
	return { searchResponses, isPartialRead: false }
}

// one recent search page's request: the handle, its start_time, the cursor of the page before it, how long a rate
// limit may hold it, and the Scan's stop signal
type SearchPageRequest = {
	handle: string
	startTime: string
	nextToken?: string
	maxRateLimitWaitMs: number
	stopSignal?: AbortSignal
}

// run one page of the recent search. a missing token or a failed response throws an error
async function runSearch({
	handle,
	startTime,
	nextToken,
	...xRequestOptions
}: SearchPageRequest): Promise<SearchResponse> {
	const searchUrl = `${RECENT_SEARCH_ENDPOINT}?${toSearchParameters(handle, startTime, nextToken)}`
	const response = await requestX(searchUrl, { ...xRequestOptions, timeoutMs: SEARCH_TIMEOUT_MS })

	// the logs keep X's body, which names the limit or rejection. the Scan records only the status
	if (!response.ok) {
		console.error(`x recent search for @${handle} returned ${response.status}: ${await response.text()}`)
		throw new Error(`x recent search returned ${response.status}`)
	}
	return (await response.json()) as SearchResponse
}

// how one X request runs: how long a rate limit may hold it before its one retry, how long each attempt may take, and
// the signal that abandons it
type XRequestOptions = { maxRateLimitWaitMs: number; timeoutMs: number; stopSignal?: AbortSignal }

// request X with the operator token, retrying once after the rate-limit reset if the wait fits the request's limit
async function requestX(url: string, xRequestOptions: XRequestOptions): Promise<Response> {
	// X requires an operator-level bearer token. without one nothing here can run at all, so throw an error
	const bearerToken = Bun.env.X_API_BEARER_TOKEN
	if (!bearerToken) {
		throw new Error("X_API_BEARER_TOKEN is not set")
	}

	// the first attempt returns unless X rate-limited it
	const response = await fetchX(url, bearerToken, xRequestOptions)
	if (response.status !== 429) {
		return throwIfCreditsDepleted(response)
	}

	// a request that may not wait, or a reset too far off for it, returns the 429 instead of holding the request
	const rateLimitWaitMs = toRateLimitWaitMs(response.headers.get("x-rate-limit-reset"), Date.now())
	if (xRequestOptions.maxRateLimitWaitMs === 0 || rateLimitWaitMs > xRequestOptions.maxRateLimitWaitMs) {
		return response
	}

	// one more attempt once the rate-limit window has reset. a stopped Scan ends the wait by throwing an error
	const retrySpreadMs = Math.floor(Math.random() * RATE_LIMIT_RETRY_SPREAD_MS)
	await sleep(rateLimitWaitMs + retrySpreadMs, undefined, { signal: xRequestOptions.stopSignal })
	return throwIfCreditsDepleted(await fetchX(url, bearerToken, xRequestOptions))
}

// one X request with the operator token, bounded by its timeout and abandoned if the Scan is stopped
function fetchX(url: string, bearerToken: string, { timeoutMs, stopSignal }: XRequestOptions): Promise<Response> {
	const timeoutSignal = AbortSignal.timeout(timeoutMs)
	return fetch(url, {
		headers: { Authorization: `Bearer ${bearerToken}` },
		signal: stopSignal ? AbortSignal.any([stopSignal, timeoutSignal]) : timeoutSignal,
	})
}

// a 402 means the pay-per-use credits are spent, which throws its own error instead of reading as a failed request.
// the logs keep X's body, which names where to add credits
async function throwIfCreditsDepleted(response: Response): Promise<Response> {
	if (response.status !== 402) {
		return response
	}
	console.error(`x api returned 402: ${await response.text()}`)
	throw new XCreditsDepletedError()
}
