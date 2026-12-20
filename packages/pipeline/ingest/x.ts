// the X ingester

import { X_HANDLE_PATTERN } from "@carlnotes/contracts/sources"
import { DAY_MS } from "@carlnotes/contracts/time"
import { X_COST_PER_READ } from "@carlnotes/models/budget"
import { FetchStatusError } from "@carlnotes/server/publicFetch"
import type { IngestResult, NewResource, Source, SourceIngester } from "./ingester"

// how far back a query looks. a Scan wants the current conversation, and an unbounded window spends reads on stale posts
const RECENCY_WINDOW_MS = 7 * DAY_MS

// how long one provider request may run before it aborts
const FETCH_TIMEOUT_MS = 10_000

// how long to wait out a 429 whose retry-after names no interval, and the limit on any interval it does name
const RATE_LIMIT_RETRY_MS = 5500
const MAX_RATE_LIMIT_RETRY_MS = 30_000

// the tweets one search asks for, which bounds what one Source can spend in a Scan
const TWEETS_PER_REQUEST = 20

// the shortened links X rewrites every url into. they say nothing on their own, so they come out of the snippet
const SHORTENED_LINK_PATTERN = /https:\/\/t\.co\/\w+/g

// xdataapi.io is the current provider and may be swapped later
const SEARCH_ENDPOINT = "https://api.xdataapi.io/v1/tweets/search"
const USER_ENDPOINT = "https://api.xdataapi.io/v1/users"

// read one handle's recent tweets as Resources. an x Source names the account to follow
export const xIngester: SourceIngester = async (source: Source) => {
	// the handle is required
	const handle = toSourceHandle(source.config)
	if (!handle) {
		throw new Error(`x source ${source.id} has no valid config.handle`)
	}

	// one request for that account's recent tweets. X needs a key, so fallbackMode stays unset
	const searchResponses = await runSearches([`from:${handle}`])
	return mergeSearchResponses(searchResponses)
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
 * Confirms that X knows the handle, and throws a FetchStatusError if the provider rejects the request.
 */
export async function readHandle(handle: string): Promise<void> {
	// a handle X would never resolve is invented, whatever the provider would say about it
	if (!X_HANDLE_PATTERN.test(handle.trim().replace(/^@/, ""))) {
		throw new Error(`x handle ${handle} is not a handle X could resolve`)
	}

	// look the account up instead of reading its tweets, so an account that posts rarely still confirms
	const username = handle.trim().replace(/^@/, "")
	const response = await requestProvider(`${USER_ENDPOINT}/${encodeURIComponent(username)}`)

	// a 404 says X has no such account: it never existed, or it was suspended or deactivated
	if (response.status === 404) {
		throw new Error(`x has no account @${username}`)
	}

	// any other rejected request is the provider saying "not now", which the caller keeps instead of dropping
	if (!response.ok) {
		throw new FetchStatusError(USER_ENDPOINT, response.status)
	}

	// a found account comes back as the profile in data
	const userResponse = (await response.json()) as { data?: { tweets?: number } | null }
	if (!userResponse.data) {
		throw new Error(`x has no account @${username}`)
	}

	// a handle a model invented often matches a real but dormant account that someone registered and left
	if (userResponse.data.tweets === 0) {
		throw new Error(`x account @${username} has never posted`)
	}
}

// the fields this ingester reads from a search response. the account's possibly sensitive mark is the one that skips
// its tweets
type SearchResponse = {
	data: { id?: string; text?: string; author?: { handle?: string; possibly_sensitive?: boolean } }[]
}

/**
 * One query with the filters the caller owns: no retweets, and only the recent window.
 * A retweet duplicates a tweet the account's own timeline already returns, so reading it is spending money on nothing.
 */
export function toBoundedQuery(query: string, nowMs: number): string {
	const sinceSeconds = Math.floor((nowMs - RECENCY_WINDOW_MS) / 1000)
	return `${query} -filter:retweets since_time:${sinceSeconds}`
}

/**
 * The Resources and the cost across every response, deduped by url.
 */
export function mergeSearchResponses(responses: SearchResponse[]): IngestResult {
	// sum what the reads cost and collect the Resources, keeping the first seen per url
	const resourceByUrl = new Map<string, NewResource>()
	let costDollars = 0
	for (const response of responses) {
		costDollars += toRequestCost(response)

		// merge this response's Resources into the deduped set
		for (const resource of toResources(response)) {
			if (!resourceByUrl.has(resource.url)) {
				resourceByUrl.set(resource.url, resource)
			}
		}
	}

	// the deduped Resources and what their reads cost
	return { resources: [...resourceByUrl.values()], costDollars }
}

/**
 * The deduped "read" Resources in one advanced search response, keyed by the tweet's canonical url. A tweet by an
 * account X marks possibly sensitive is skipped.
 */
export function toResources(response: SearchResponse): NewResource[] {
	// keep the first Resource seen per url so a tweet repeated within one response collapses to one
	const resourceByUrl = new Map<string, NewResource>()
	for (const tweet of response.data) {
		// a tweet missing its id or its author handle has no url to key on, and a null url would break the batch insert.
		// a possibly sensitive account's tweet is skipped too
		const handle = tweet.author?.handle
		if (!tweet.id || !handle || tweet.author?.possibly_sensitive) {
			continue
		}

		// the url is built from the handle and the id instead of the one the provider echoes back
		const url = `https://x.com/${handle}/status/${tweet.id}`
		if (!resourceByUrl.has(url)) {
			resourceByUrl.set(url, {
				url,
				title: `@${handle} on X`,
				kind: "read",
				snippet: toSnippet(tweet.text),
				contentHash: null,
			})
		}
	}
	return [...resourceByUrl.values()]
}

/**
 * A tweet's text as the Resource's snippet, with the shortened links stripped out.
 * A tweet that was only a link leaves nothing to score, so it reads as no snippet instead of as a bare url.
 */
export function toSnippet(text: string | undefined): string | null {
	return text?.replace(SHORTENED_LINK_PATTERN, "").trim() || null
}

/**
 * What one request's reads cost. The provider bills each tweet it returns, so an empty response costs nothing.
 */
export function toRequestCost(response: SearchResponse): number {
	return response.data.length * X_COST_PER_READ
}

/**
 * How long to wait out a 429 "Too Many Requests" code: the seconds its retry-after names, otherwise the default.
 * Always limited.
 */
export function toRetryPauseMs(headers: Headers): number {
	// a missing, unreadable, or zero interval waits the default instead
	const waitMs = Number(headers.get("retry-after")) * 1000
	return Math.min(waitMs > 0 ? waitMs : RATE_LIMIT_RETRY_MS, MAX_RATE_LIMIT_RETRY_MS)
}

// run the queries one at a time and keep the responses that succeeded
async function runSearches(searchQueries: string[]): Promise<SearchResponse[]> {
	// collect the responses that succeeded and log each query that failed
	const searchResponses: SearchResponse[] = []
	for (const query of searchQueries) {
		try {
			searchResponses.push(await runSearch(query))
		} catch (error) {
			console.error("x search query failed", error)
		}
	}

	// every query failing means the search itself is broken, so fail the Source instead of reporting zero results
	if (searchQueries.length > 0 && searchResponses.length === 0) {
		throw new Error(`all ${searchQueries.length} x search queries failed`)
	}
	return searchResponses
}

// run one query through search. the API key is required, so a missing key or a failed response throws an error
async function runSearch(query: string): Promise<SearchResponse> {
	// this ingest runs as a Temporal activity, so reading the clock here is fine
	const searchParameters = new URLSearchParams({
		q: toBoundedQuery(query, Date.now()),
		product: "Latest",
		count: String(TWEETS_PER_REQUEST),
	})
	return toSearchResponse(await requestProvider(`${SEARCH_ENDPOINT}?${searchParameters}`))
}

// request the provider with the operator key, retrying once when it rate-limits the call
async function requestProvider(url: string): Promise<Response> {
	// the provider requires an operator-level key. without one nothing here can run at all, so throw an error
	const apiKey = Bun.env.XDATAAPI_API_KEY
	if (!apiKey) {
		throw new Error("XDATAAPI_API_KEY is not set")
	}

	// the first attempt, then one more after the interval the rate limit names has passed
	const response = await fetchProvider(url, apiKey)
	if (response.status !== 429) {
		return response
	}
	await Bun.sleep(toRetryPauseMs(response.headers))
	return fetchProvider(url, apiKey)
}

// one provider request with the operator key, bounded by the fetch timeout
function fetchProvider(url: string, apiKey: string): Promise<Response> {
	return fetch(url, { headers: { "x-api-key": apiKey }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
}

// read the tweets out of a response. a failed response throws an error, and runSearches keeps the queries that succeeded
async function toSearchResponse(response: Response): Promise<SearchResponse> {
	// the body names which limit or rejection it was, which the status alone leaves to guesswork
	if (!response.ok) {
		throw new Error(`x search returned ${response.status}: ${await response.text()}`)
	}

	// a response without a data array would break the merge, so it reads as an empty one
	const searchResponse = (await response.json()) as Partial<SearchResponse>
	return { data: searchResponse.data ?? [] }
}
