// the news routes: a session for the user's own news, the window and the cursor, a profile's news for anyone, the
// visitor audience, a visitor's cached first page, a person's own cached first page and its clear, and the read limit
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import type { TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import * as topicViewAccess from "@carlnotes/db/topicViewAccess"
import { toSignedInApp } from "../testSession"
import { RECAP_BUDGET_DENIED } from "../topic/recapCache"
import * as recap from "../topic/updatesRecap"
import { newsRoute } from "./newsRoute"
import * as news from "./readTopicUpdates"
import { clearOwnTopicUpdates } from "./topicUpdatesCaches"

// the page every read here returns
const NEWS_RESULT: TopicUpdatesResponse = { newsEvents: [], podcastEpisodes: [], total: 45, cursor: "window" }

// each test reads through its own empty Redis
beforeEach(() => {
	stubRedisClient()
})

// put the connection pool, Redis, and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test("a user's own news needs a session", async () => {
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const response = await newsRoute.request("/news")
	expect(response.status).toBe(401)
	expect(readSpy).not.toHaveBeenCalled()
})

test("a read that names no window reads the user's week", async () => {
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const response = await toSignedInApp(newsRoute, "news-user-1").request("/news")
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual(NEWS_RESULT)
	expect(readSpy.mock.calls[0]?.[0]).toEqual({
		profileUserId: "news-user-1",
		userId: "news-user-1",
		window: "week",
		page: 1,
	})
})

test("a read passes its window, its page, and its cursor on", async () => {
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	await toSignedInApp(newsRoute, "news-user-2").request("/news?window=hour&page=3&cursor=abc")
	expect(readSpy.mock.calls[0]?.[0]).toMatchObject({ window: "hour", page: 3, cursor: "abc" })
})

test("a window the picker does not offer is invalid input", async () => {
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const response = await toSignedInApp(newsRoute, "news-user-3").request("/news?window=month")
	expect(response.status).toBe(400)
	expect(readSpy).not.toHaveBeenCalled()
})

test("a cursor the window did not return is invalid input", async () => {
	spyOn(news, "readTopicUpdates").mockResolvedValue(null)
	const response = await toSignedInApp(newsRoute, "news-user-4").request("/news?cursor=abc")
	expect(response.status).toBe(400)
})

test("a visitor reads a profile's news as a visitor", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const response = await newsRoute.request("/profiles/profile-user-1/news?window=day")
	expect(response.status).toBe(200)
	expect(readSpy.mock.calls[0]?.[0]).toEqual({
		profileUserId: "profile-user-1",
		userId: null,
		window: "day",
		page: 1,
	})
})

test("a session reads another person's news under its own id", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	await toSignedInApp(newsRoute, "news-user-5").request("/profiles/profile-user-1/news")
	expect(readSpy.mock.calls[0]?.[0]).toMatchObject({ profileUserId: "profile-user-1", userId: "news-user-5" })
})

test("a session in the visitor audience reads a profile's news as a visitor, from the visitor's cache", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const cacheSpy = spyOn(redis, "cacheJson")
	await toSignedInApp(newsRoute, "news-admin-1").request("/profiles/profile-user-1/news?audience=visitor")
	expect(readSpy.mock.calls[0]?.[0]).toEqual({ profileUserId: "profile-user-1", userId: null, window: "week", page: 1 })
	expect(cacheSpy.mock.calls[0]?.[0].key).toBe("visitor-news:profile-user-1:week")
})

test("an unknown profile audience is invalid input", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const response = await newsRoute.request("/profiles/profile-user-1/news?audience=owner")
	expect(response.status).toBe(400)
	expect(readSpy).not.toHaveBeenCalled()
})

test("a visitor's first page is cached by the profile and the window for a minute", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const cacheSpy = spyOn(redis, "cacheJson")
	await newsRoute.request("/profiles/profile-user-1/news?window=day")
	expect(cacheSpy.mock.calls[0]?.[0]).toMatchObject({ key: "visitor-news:profile-user-1:day", ttlMs: 60_000 })

	// another window is another key
	await newsRoute.request("/profiles/profile-user-1/news")
	expect(cacheSpy.mock.calls[1]?.[0].key).toBe("visitor-news:profile-user-1:week")
})

test("a cached first page returns to the next visitor with no read of the news", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	await newsRoute.request("/profiles/profile-user-1/news")
	const response = await newsRoute.request("/profiles/profile-user-1/news")
	expect(await response.json()).toEqual(NEWS_RESULT)
	expect(readSpy).toHaveBeenCalledTimes(1)
})

test("another user's read, a later page, and a read with a cursor are never cached", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const cacheSpy = spyOn(redis, "cacheJson")

	// another user's read of the profile, and the person's own later page and read with a cursor
	await toSignedInApp(newsRoute, "news-user-7").request("/profiles/profile-user-1/news")
	await toSignedInApp(newsRoute, "profile-user-1").request("/news?page=2")
	await toSignedInApp(newsRoute, "profile-user-1").request("/news?cursor=abc")

	// a visitor's later page, and a visitor's read with a cursor
	await newsRoute.request("/profiles/profile-user-1/news?page=2")
	await newsRoute.request("/profiles/profile-user-1/news?cursor=abc")
	expect(readSpy).toHaveBeenCalledTimes(5)
	expect(cacheSpy).not.toHaveBeenCalled()
})

test("a person's own first page is cached by the person and the window for a minute, on both routes", async () => {
	stubConnectionPool(() => [["profile-user-1"]])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const cacheSpy = spyOn(redis, "cacheJson")
	const app = toSignedInApp(newsRoute, "profile-user-1")
	await app.request("/news?window=day")
	expect(cacheSpy.mock.calls[0]?.[0]).toMatchObject({ key: "own-news:profile-user-1:day", ttlMs: 60_000 })

	// the person's read of their own profile shares the copy, so the second read reads no news row
	await app.request("/profiles/profile-user-1/news?window=day")
	expect(cacheSpy.mock.calls[1]?.[0].key).toBe("own-news:profile-user-1:day")
	expect(readSpy).toHaveBeenCalledTimes(1)
})

test("a person's own comment shows on their next read, and another reader never reads their copy", async () => {
	// the person's first page before and after their comment, from a read that sees the comment once it is posted
	stubConnectionPool(() => [["profile-user-1"]])
	const commentNews: TopicUpdatesResponse = { ...NEWS_RESULT, total: 46 }
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const personApp = toSignedInApp(newsRoute, "profile-user-1")
	await personApp.request("/news")

	// the comment's write clears the person's copy, so the next read reads the comment
	readSpy.mockResolvedValue(commentNews)
	await clearOwnTopicUpdates("profile-user-1")
	expect(await (await personApp.request("/news")).json()).toEqual(commentNews)

	// another reader of the person's profile reads for themselves, never from the person's copy
	readSpy.mockResolvedValue(NEWS_RESULT)
	const strangerResponse = await toSignedInApp(newsRoute, "news-user-8").request("/profiles/profile-user-1/news")
	expect(await strangerResponse.json()).toEqual(NEWS_RESULT)
	expect(readSpy.mock.calls.at(-1)?.[0]).toMatchObject({ profileUserId: "profile-user-1", userId: "news-user-8" })
})

test("a profile nobody has reads as missing", async () => {
	stubConnectionPool(() => [])
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)
	const response = await newsRoute.request("/profiles/nobody/news")
	expect(response.status).toBe(404)
	expect(readSpy).not.toHaveBeenCalled()
})

test("the 121st read inside a minute is rejected as rate limited", async () => {
	// the counter returns each read's place in the minute
	let hitCount = 119
	spyOn(redisRateLimits, "incrementRateLimitWindow").mockImplementation(async () => {
		hitCount += 1
		return { count: hitCount, resetAt: Date.now() + 60_000 }
	})
	const readSpy = spyOn(news, "readTopicUpdates").mockResolvedValue(NEWS_RESULT)

	// the 120th read passes and the 121st is rejected before it reads
	const app = toSignedInApp(newsRoute, "news-user-6")
	expect((await app.request("/news")).status).toBe(200)
	const rejectedResponse = await app.request("/news")
	expect(rejectedResponse.status).toBe(429)
	expect(readSpy).toHaveBeenCalledTimes(1)
})

test("a Team, home and profile expose the same window-wide recent updates video fields through their typed reads", async () => {
	// stub a successful news read
	stubConnectionPool(() => [["person"]])
	const result = { ...NEWS_RESULT, hasRecentUpdatesVideo: true, recentUpdatesVideoAnchor: "signed-window" }
	const read = spyOn(news, "readTopicUpdates").mockResolvedValue(result)
	const app = toSignedInApp(newsRoute, "person")
	// check the response on each route
	for (const path of ["/home/topic-updates", "/profiles/person/topic-updates", "/teams/team/topic-updates"]) {
		const response = await app.request(`${path}?window=hour`)
		expect(response.status).toBe(200)
		expect(await response.json()).toEqual(result)
	}
	// verify the team read used the signed-in user and hour window
	expect(read.mock.calls.at(-1)?.[0]).toMatchObject({ teamId: "team", userId: "person", window: "hour" })
})

test.each(["profile", "team"] as const)(
	"the %s recap uses the reader's visible updates, and a visibility change invalidates it",
	async (place) => {
		const target = place === "profile" ? { profileUserId: "target" } : { teamId: "target" }
		const app = toSignedInApp(newsRoute, "member")
		const path = `/topic-updates/recap?place=${place}&targetId=target&window=day`
		const write = spyOn(recap, "writeRecapWithinBudget").mockImplementation(async (_, subjects) =>
			subjects.topicNames.join(", "),
		)
		let memberCanRead = true

		// The note receives only the fields on the authorized news page and shares no cache across audiences.
		const read = spyOn(news, "readTopicUpdates").mockImplementation(async ({ userId }) => ({
			...NEWS_RESULT,
			newsEvents: [
				{
					topicName: userId && memberCanRead ? "Member topic" : "Public topic",
					title: "Visible title",
				} as TopicUpdatesResponse["newsEvents"][number],
			],
		}))
		expect(await (await newsRoute.request(path)).json()).toEqual({ recap: "Public topic" })
		expect(await (await app.request(path)).json()).toEqual({ recap: "Member topic" })
		expect(await (await app.request(path)).json()).toEqual({ recap: "Member topic" })
		expect(write).toHaveBeenCalledTimes(2)
		expect(read).toHaveBeenCalledWith({ ...target, userId: "member", window: "day", page: 1 })
		expect(write).toHaveBeenCalledWith(null, { topicNames: ["Public topic"], subjectTitles: ["Visible title"] })

		// Revisiting after losing access rechecks the source before returning any stored text.
		memberCanRead = false
		expect(await (await app.request(path)).json()).toEqual({ recap: "Public topic" })
		read.mockResolvedValue(null)
		expect((await app.request(path)).status).toBe(404)
		read.mockResolvedValue(NEWS_RESULT)
		expect(await (await app.request(path)).json()).toEqual({ recap: null })
		expect(write).toHaveBeenCalledTimes(3)
	},
)

test("only the owner's Café replays the original period with current permissions and its original date", async () => {
	const readerApp = toSignedInApp(newsRoute, "person")
	const recapPath = "/topic-updates/recap?place=profile&targetId=person&window=week"
	const writeRecap = spyOn(recap, "writeRecapWithinBudget")
		.mockResolvedValueOnce("Earlier news.")
		.mockResolvedValue(RECAP_BUDGET_DENIED)
	const newsEvent = {
		id: "original",
		topicId: "coffee",
		topicName: "Coffee",
		title: "Roasting",
	} as TopicUpdatesResponse["newsEvents"][number]
	const originalPage = { ...NEWS_RESULT, newsEvents: [newsEvent], cursor: "yesterday" }
	const readPage = spyOn(news, "readTopicUpdates").mockResolvedValue(originalPage)

	// save a recap and change the visible first page.
	const yesterday = Date.now() - DAY_MS
	const writeClock = spyOn(Date, "now").mockReturnValue(yesterday)
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: "Earlier news." })
	writeClock.mockRestore()
	const currentPage = { ...NEWS_RESULT, newsEvents: [{ ...newsEvent, id: "new", title: "Grinding" }] }
	readPage.mockImplementation(async ({ cursor }) => (cursor === originalPage.cursor ? originalPage : currentPage))

	// reread the original page as the same reader after the current subjects change.
	expect(await (await readerApp.request(recapPath)).json()).toEqual({
		recap: `AI recap from ${toUtcDay(new Date(yesterday))} · Earlier news.`,
	})
	expect(readPage).toHaveBeenLastCalledWith({
		profileUserId: "person",
		userId: "person",
		window: "week",
		page: 1,
		cursor: "yesterday",
	})
	readPage.mockImplementation(async ({ cursor }) => (cursor ? null : currentPage))
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: null })
	readPage.mockResolvedValue(currentPage)
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: null })
	expect(writeRecap).toHaveBeenCalledTimes(2)

	// keep other readers, audiences, periods and Teams separate even if they see the original rows.
	readPage.mockImplementation(async ({ cursor }) => (cursor ? originalPage : currentPage))
	expect(await (await readerApp.request(recapPath.replace("week", "day"))).json()).toEqual({ recap: null })
	expect(await (await readerApp.request(recapPath.replace("profile", "team"))).json()).toEqual({ recap: null })
	expect(await (await readerApp.request(`${recapPath}&audience=visitor`)).json()).toEqual({ recap: null })
	expect(await (await toSignedInApp(newsRoute, "other").request(recapPath)).json()).toEqual({ recap: null })
	expect(await (await newsRoute.request(recapPath)).json()).toEqual({ recap: null })
})

test("Café checks closed Inspections on both pages and reads an unchanged page only once", async () => {
	const storedValues = stubRedisClient()
	const readerApp = toSignedInApp(newsRoute, "owner")
	const recapPath = "/topic-updates/recap?place=profile&targetId=owner&window=day"
	const newsEvent = {
		id: "episode:one",
		topicId: "repo",
		topicInspectionKind: "quality",
		topicName: "Code",
		title: "Report",
	} as TopicUpdatesResponse["newsEvents"][number]
	const originalPage = { ...NEWS_RESULT, newsEvents: [newsEvent], cursor: "original" }
	const readPage = spyOn(news, "readTopicUpdates").mockResolvedValue(originalPage)
	const loadClosedTopicIds = spyOn(topicViewAccess, "loadClosedInspectionTopicIds").mockResolvedValue(new Set<string>())

	// keep yesterday's note after the daily key expires.
	const writeRecap = spyOn(recap, "writeRecapWithinBudget")
		.mockResolvedValueOnce("Good news.")
		.mockResolvedValue(RECAP_BUDGET_DENIED)
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: "Good news." })
	// expire the current day without clearing the retained text.
	for (const key of storedValues.keys()) {
		if (key.includes("topic-updates-recap:")) {
			storedValues.delete(key)
		}
	}
	// reuse today's access check for an unchanged page.
	readPage.mockClear()
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: expect.stringContaining(" · Good news.") })
	expect(readPage).toHaveBeenCalledTimes(1)
	expect(loadClosedTopicIds).toHaveBeenCalledWith([{ id: "repo", inspectionKind: "quality" }])

	// close the grant while the same episode remains visible in the news.
	loadClosedTopicIds.mockResolvedValue(new Set(["repo"]))
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: null })
	const currentPage = { ...NEWS_RESULT, newsEvents: [{ ...newsEvent, topicId: "other", title: "Different" }] }
	readPage.mockImplementation(async ({ cursor }) => (cursor ? originalPage : currentPage))
	expect(await (await readerApp.request(recapPath)).json()).toEqual({ recap: null })
	expect(writeRecap).toHaveBeenCalledTimes(3)
})
