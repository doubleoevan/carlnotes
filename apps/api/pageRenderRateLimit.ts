// the visitors' page render limit, for the requests that reach the origin past the edge cache, counted in Redis by the
// client address

import type { MiddlewareHandler } from "hono"
import { rateLimiter } from "hono-rate-limiter"
import type { AppEnv } from "./currentUser"
import { RATE_LIMIT_WINDOW_MS, toRateLimitKey, toRateLimitStore } from "./rateLimit"
import { isSignedInRequest } from "./signedInRequest"
import { isExternalAddress, resolveClientAddress } from "./trustedProxies"

// how many page renders one visitor address may ask the origin for in one rate limit window
export const PAGE_RENDER_RATE_LIMIT = 120

// the visitors' page render limiter, keyed by the client address. a request with an unknown or internal address, which
// a missed proxy hop gives every visitor, is skipped, and so is one whose session cookie names a valid session. a
// missing, malformed, expired, or forged session cookie is counted like a visitor's. it sets no rate limit headers on
// the pages the edge shares
export const pageRenderRateLimiter = toPageRenderRateLimiter({ isSessionSkipped: true })

// the topic widget's page render limiter, in the same count. the widget renders as a visitor for every request, so a
// session skips nothing
export const topicWidgetRateLimiter = toPageRenderRateLimiter({ isSessionSkipped: false })

/**
 * Returns a page render limiter over the visitors' shared count, which skips a valid session only if isSessionSkipped.
 */
function toPageRenderRateLimiter({ isSessionSkipped }: { isSessionSkipped: boolean }): MiddlewareHandler<AppEnv> {
	return rateLimiter<AppEnv>({
		windowMs: RATE_LIMIT_WINDOW_MS,
		limit: PAGE_RENDER_RATE_LIMIT,
		standardHeaders: false,
		keyGenerator: (context) => toRateLimitKey({ userId: null, clientAddress: resolveClientAddress(context.req.raw) }),
		skip: async (context) =>
			!isExternalAddress(resolveClientAddress(context.req.raw)) ||
			(isSessionSkipped && (await isSignedInRequest(context.req.raw))),
		handler: (context) =>
			context.text("too many requests, try again in a minute", 429, {
				"Retry-After": String(RATE_LIMIT_WINDOW_MS / 1000),
			}),
		store: toRateLimitStore("rate-limit:page-render"),
	})
}
