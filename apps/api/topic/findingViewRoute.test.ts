// finding view route tests: a visitor's open returns 204 and counts a view only from a person on the app's own origin,
// and the count adds a view only to a finding a visitor may see
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { takeDailyCountEntries } from "@carlnotes/db/dailyCountBuffer"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as findingFeedback from "./findingFeedback"
import { countVisitorFindingView } from "./findingFeedback"
import * as findingPermissions from "./findingPermissions"
import { findingsRoute } from "./findingsRoute"
import * as teamBookmarks from "./teamBookmarks"

// a browser's and a crawler's same-origin requests, each with its address
const BROWSER_HEADERS = {
	"user-agent": "Mozilla/5.0 Firefox/130.0",
	"x-forwarded-for": "203.0.113.7",
	"sec-fetch-site": "same-origin",
}
const CRAWLER_HEADERS = { ...BROWSER_HEADERS, "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }

// the auth secret that keys a visitor's rate limit, set for each test and put back after
let savedAuthSecret: string | undefined

beforeEach(() => {
	savedAuthSecret = Bun.env.BETTER_AUTH_SECRET
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	stubRedisClient()
})

afterEach(() => {
	Bun.env.BETTER_AUTH_SECRET = savedAuthSecret
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test("a Team bookmark page requires the Finding to remain visible", async () => {
	// Reject a missing cursor or hidden Finding before loading names.
	const visible = spyOn(findingPermissions, "isTopicFindingVisible").mockResolvedValue(false)
	const page = spyOn(teamBookmarks, "loadTeamBookmarkPage").mockResolvedValue({ bookmarks: [], nextCursor: null })
	const path = "/topic-findings/kept/team-bookmarks"
	expect((await findingsRoute.request(path)).status).toBe(400)
	expect((await findingsRoute.request(path + "?cursor=last")).status).toBe(404)
	expect(page).not.toHaveBeenCalled()

	// Continue after the last displayed member.
	visible.mockResolvedValue(true)
	const response = await findingsRoute.request(path + "?cursor=last")
	expect(await response.json()).toEqual({ bookmarks: [], nextCursor: null })
	expect(page).toHaveBeenCalledWith("kept", "last")
})

// post a visitor's open of the finding with the given headers
function postVisitorView(headers: Record<string, string>): Promise<Response> {
	return Promise.resolve(findingsRoute.request("/topic-findings/finding-1/view", { method: "POST", headers }))
}

test("a visitor's open from the app counts a view and the day's view, and returns 204", async () => {
	const countVisitorFindingViewSpy = spyOn(findingFeedback, "countVisitorFindingView").mockResolvedValue(true)
	const response = await postVisitorView(BROWSER_HEADERS)
	expect(response.status).toBe(204)
	expect(countVisitorFindingViewSpy).toHaveBeenCalledWith("finding-1")

	// the day's buffer holds one view of the finding, from no known place
	const [dailyCountEntry] = (await takeDailyCountEntries()) ?? []
	expect(dailyCountEntry?.dailyCountRow).toMatchObject({
		dailyCountKind: "view",
		itemKind: "finding",
		itemId: "finding-1",
		place: null,
	})
})

test("a crawler's open and another website's open return 204 and count nothing", async () => {
	const countVisitorFindingViewSpy = spyOn(findingFeedback, "countVisitorFindingView").mockResolvedValue(true)
	const crawlerResponse = await postVisitorView(CRAWLER_HEADERS)
	const crossSiteResponse = await postVisitorView({ ...BROWSER_HEADERS, "sec-fetch-site": "cross-site" })
	expect([crawlerResponse.status, crossSiteResponse.status]).toEqual([204, 204])
	expect(countVisitorFindingViewSpy).not.toHaveBeenCalled()
})

test("a visitor's view adds one to a finding they may see, and nothing to one they may not", async () => {
	// a finding a visitor may see gets one more view
	const sentQueries = stubConnectionPool((sentQuery) => (sentQuery.text.startsWith('update "findings"') ? [["f"]] : []))
	const isTopicFindingVisibleSpy = spyOn(findingPermissions, "isTopicFindingVisible").mockResolvedValue(true)
	await countVisitorFindingView("finding-1")
	expect(isTopicFindingVisibleSpy).toHaveBeenCalledWith(null, "finding-1")
	expect(sentQueries.some((sentQuery) => sentQuery.text.includes('"view_count" = "findings"."view_count" + 1'))).toBe(
		true,
	)

	// a finding on a topic a visitor may not see is left alone
	const hiddenQueries = stubConnectionPool()
	isTopicFindingVisibleSpy.mockResolvedValue(false)
	await countVisitorFindingView("finding-2")
	expect(hiddenQueries.some((sentQuery) => sentQuery.text.startsWith('update "findings"'))).toBe(false)
})
