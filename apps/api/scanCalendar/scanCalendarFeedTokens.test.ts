// scan calendar feed token tests, through the routes: the url is created once, a reset returns a new url, the earlier
// url and an unknown token are not found, a signed-out visitor gets no url, the reported path holds no token, and a
// write to the feed url is rejected
import { afterEach, beforeEach, expect, test } from "bun:test"
import { toReportedPath } from "@carlnotes/contracts/reportedPath"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toSignedInApp } from "../testSession"
import { scanCalendarRoute } from "./scanCalendarRoute"

// each user's token, as the stubbed table holds it
let tokensByUserId = new Map<string, string>()

// the token table answered from the map
beforeEach(() => {
	tokensByUserId = new Map()
	stubConnectionPool(toTokenTableRows)
})

// the database goes back after each test
afterEach(() => {
	restoreConnectionPool()
})

// an insert that keeps an earlier token unless it updates, the two reads, and nothing for every other read
function toTokenTableRows({ text, values }: SentQuery): unknown[] {
	// an insert sends the row's id, its user and its token, in that order
	if (text.startsWith('insert into "scan_calendar_feed_tokens"')) {
		const [, userId = "", token = ""] = values as string[]
		const isKept = tokensByUserId.has(userId) && !text.includes("do update")
		tokensByUserId.set(userId, isKept ? (tokensByUserId.get(userId) ?? token) : token)
		return []
	}

	// a user's token
	if (text.startsWith('select "token" from "scan_calendar_feed_tokens"')) {
		const token = tokensByUserId.get(values[0] as string)
		return token ? [[token]] : []
	}

	// the user a token names
	if (text.startsWith('select "user_id" from "scan_calendar_feed_tokens"')) {
		const userEntry = [...tokensByUserId].find(([, token]) => token === values[0])
		return userEntry ? [[userEntry[0]]] : []
	}
	return []
}

// the user's feed url, read or reset
async function requestFeedUrl(path = "/scan-calendar/feed", method = "GET"): Promise<string> {
	const response = await toSignedInApp(scanCalendarRoute, "user-1").request(path, { method })
	expect(response.status).toBe(200)
	return ((await response.json()) as { feedUrl: string }).feedUrl
}

// the feed a url names, as a calendar app fetches it
function requestFeed(feedUrl: string): Promise<Response> {
	return Promise.resolve(new Hono<AppEnv>().route("/", scanCalendarRoute).request(new URL(feedUrl).pathname))
}

test("the url is created once and serves the feed to a request with no session", async () => {
	// two reads return one url
	const feedUrl = await requestFeedUrl()
	expect(await requestFeedUrl()).toBe(feedUrl)
	expect(feedUrl).toMatch(/\/api\/calendar-feeds\/[\w-]{32}\.ics$/)

	// the feed answers as a calendar with no session
	const response = await requestFeed(feedUrl.replace("/api/", "/"))
	expect(response.status).toBe(200)
	expect(response.headers.get("content-type")).toBe("text/calendar; charset=utf-8")
	expect(response.headers.get("x-robots-tag")).toBe("noindex")
	expect(await response.text()).toStartWith("BEGIN:VCALENDAR\r\n")
})

test("a reset returns a new url, and the earlier url and an unknown token are not found", async () => {
	// the url before and after the reset
	const earlierFeedUrl = await requestFeedUrl()
	const feedUrl = await requestFeedUrl("/scan-calendar/feed/reset", "POST")
	expect(feedUrl).not.toBe(earlierFeedUrl)

	// only the new url answers
	expect((await requestFeed(feedUrl.replace("/api/", "/"))).status).toBe(200)
	expect((await requestFeed(earlierFeedUrl.replace("/api/", "/"))).status).toBe(404)
	expect((await requestFeed("https://carlnotes.com/calendar-feeds/unknown-token.ics")).status).toBe(404)
	expect((await requestFeed(feedUrl.replace("/api/", "/").replace(".ics", ".xml"))).status).toBe(404)
})

test("a signed-out visitor gets no url, and the reported path holds no token", async () => {
	// no url without a session
	const app = new Hono<AppEnv>().route("/", scanCalendarRoute)
	expect((await app.request("/scan-calendar/feed")).status).toBe(401)
	expect((await app.request("/scan-calendar/feed/reset", { method: "POST" })).status).toBe(401)

	// the feed's path reports as its route's shape
	const { pathname } = new URL(await requestFeedUrl())
	expect(toReportedPath(pathname)).toBe("/api/calendar-feeds/:tokenFile")
})

test("an edit or a delete sent to the feed url is rejected and writes nothing", async () => {
	// the url, and the token table before the requests
	const { pathname } = new URL(await requestFeedUrl())
	const tokensBefore = [...tokensByUserId]

	// each write is not found, and the token stays
	const app = new Hono<AppEnv>().route("/", scanCalendarRoute)
	for (const method of ["PUT", "POST", "DELETE"]) {
		expect((await app.request(pathname.replace("/api/", "/"), { method })).status).toBe(404)
	}
	expect([...tokensByUserId]).toEqual(tokensBefore)
})
