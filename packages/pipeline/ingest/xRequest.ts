import { setTimeout as sleep } from "node:timers/promises"
import { MINUTE_MS } from "@carlnotes/contracts/time"
// the longest wait before the one retry of a rate-limited first page, X's whole fifteen-minute window. a later page and
// a handle check are not retried
export const MAX_RATE_LIMIT_WAIT_MS = 15 * MINUTE_MS + 5000

// the wait if a 429 names no reset time, and the margin past a named reset time. the spread keeps the Scans that X
// limited at once from retrying in the same second
const RATE_LIMIT_FALLBACK_WAIT_MS = 5000
const RATE_LIMIT_RESET_MARGIN_MS = 1000
export const RATE_LIMIT_RETRY_SPREAD_MS = 5000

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

// Return a long reset to the workflow before it spends a Scan slot waiting.
export class XReadDeferred extends Error {
	constructor(
		readonly retryAt: number,
		readonly search: { handle: string; startTime: string },
	) {
		super("X search is waiting for its rate limit to reset")
	}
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

// how one X request runs: how long a rate limit may hold it before its one retry, how long each attempt may take, and
// the signal that abandons it
type XRequestOptions = {
	maxRateLimitWaitMs: number
	stopSignal?: AbortSignal
	deferredSearch?: { handle: string; startTime: string }
	timeoutMs: number
}

// request X with the operator token, retrying once after the rate-limit reset if the wait fits the request's limit
export async function requestX(url: string, xRequestOptions: XRequestOptions): Promise<Response> {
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
	const waitMs = rateLimitWaitMs + retrySpreadMs
	if (xRequestOptions.deferredSearch && waitMs > 3000) {
		xRequestOptions.stopSignal?.throwIfAborted()
		await response.body?.cancel()
		throw new XReadDeferred(Date.now() + waitMs, xRequestOptions.deferredSearch)
	}
	// Keep short waits and direct smoke reads local.
	await sleep(waitMs, undefined, { signal: xRequestOptions.stopSignal })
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
