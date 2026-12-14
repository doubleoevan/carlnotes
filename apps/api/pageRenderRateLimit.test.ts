// page render limit tests: a visitor's address is counted, and only a session cookie that names a valid session skips
// the count. no cookie, a forged cookie, and an expired cookie all get the visitor limit
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { Hono } from "hono"
import { auth } from "./auth"
import type { AppEnv } from "./currentUser"
import { PAGE_RENDER_RATE_LIMIT, pageRenderRateLimiter, topicWidgetRateLimiter } from "./pageRenderRateLimit"

// the session cookies a page request may send. the session lookup finds only the valid one
const VALID_SESSION_COOKIE = "better-auth.session_token=valid-token.signature"
const FORGED_SESSION_COOKIE = "better-auth.session_token=forged-token.signature"
const EXPIRED_SESSION_COOKIE = "better-auth.session_token=expired-token.signature"

// put the session lookup and the Redis client back after each test
afterEach(() => {
	mock.restore()
	restoreRedisClient()
})

/**
 * Returns an app behind a page render limiter, the visitors' unless named, with a session lookup that finds only the
 * valid session cookie's session, as Better Auth finds no session for a forged or expired token.
 */
function toLimitedPageApp(limiter = pageRenderRateLimiter): Hono<AppEnv> {
	stubRedisClient()
	spyOn(auth.api, "getSession").mockImplementation((async ({ headers }: { headers: Headers }) =>
		headers.get("cookie") === VALID_SESSION_COOKIE
			? { user: { id: "user-1" }, session: { id: "session-1" } }
			: null) as never)
	return new Hono<AppEnv>().use(limiter).get("/topics/t1", (context) => context.text("page"))
}

/**
 * Returns the statuses of one more page request than the limit allows, from one address with this cookie, if any.
 */
async function toPageStatuses(limitedApp: Hono<AppEnv>, address: string, cookie?: string): Promise<number[]> {
	const headers: Record<string, string> = { "x-forwarded-for": address, ...(cookie ? { cookie } : {}) }
	const statuses: number[] = []
	for (let i = 0; i <= PAGE_RENDER_RATE_LIMIT; i++) {
		statuses.push((await limitedApp.request("/topics/t1", { headers })).status)
	}
	return statuses
}

// a visitor's page renders past the limit respond 429 with a retry, and no rate limit header reaches a shared page
test("a visitor with no session cookie is limited past the page render limit", async () => {
	const limitedApp = toLimitedPageApp()

	// the requests up to the limit pass and the next is limited
	const statuses = await toPageStatuses(limitedApp, "203.0.113.9")
	expect(new Set(statuses.slice(0, PAGE_RENDER_RATE_LIMIT))).toEqual(new Set([200]))
	expect(statuses.at(-1)).toBe(429)

	// the limited response says when to retry, and an allowed one shows no count
	const limitedPageResponse = await limitedApp.request("/topics/t1", { headers: { "x-forwarded-for": "203.0.113.9" } })
	expect(limitedPageResponse.headers.get("Retry-After")).toBe("60")
	expect(limitedPageResponse.headers.get("Content-Type")).toContain("text/plain")
	const pageResponse = await limitedApp.request("/topics/t1", { headers: { "x-forwarded-for": "203.0.113.10" } })
	expect(pageResponse.headers.has("RateLimit-Remaining")).toBe(false)
})

// a session cookie alone no longer skips the limit: a forged or expired one is counted like a visitor's
test("a forged or expired session cookie gets the visitor limit", async () => {
	const limitedApp = toLimitedPageApp()
	expect((await toPageStatuses(limitedApp, "203.0.113.11", FORGED_SESSION_COOKIE)).at(-1)).toBe(429)
	expect((await toPageStatuses(limitedApp, "203.0.113.12", EXPIRED_SESSION_COOKIE)).at(-1)).toBe(429)
})

// a valid session keeps the signed-in pass, and so does an internal address, which a missed proxy hop gives every
// visitor
test("a valid session and an internal address are never limited here", async () => {
	const limitedApp = toLimitedPageApp()
	expect(new Set(await toPageStatuses(limitedApp, "203.0.113.13", VALID_SESSION_COOKIE))).toEqual(new Set([200]))
	expect(new Set(await toPageStatuses(limitedApp, "10.0.0.5"))).toEqual(new Set([200]))
})

// the topic widget renders as a visitor for every request, so its limit counts a valid session too
test("the topic widget's limit counts a valid session like a visitor's", async () => {
	const limitedApp = toLimitedPageApp(topicWidgetRateLimiter)
	expect((await toPageStatuses(limitedApp, "203.0.113.14", VALID_SESSION_COOKIE)).at(-1)).toBe(429)
})
