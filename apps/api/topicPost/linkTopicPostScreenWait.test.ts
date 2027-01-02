// a link Topic Post's publish while its page is still being screened: the polls, the one screen and count they share,
// the last request, and a publish without Redis
import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { PENDING_WAIT_HEADER } from "@carlnotes/contracts/pendingWork"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "@carlnotes/db/redisClientStub"
import * as socialLimits from "@carlnotes/db/socialLimits"
import * as linkTopicPostScreen from "@carlnotes/pipeline/topicPosts/linkTopicPostScreen"
import { waitForBackgroundWork } from "../backgroundWork"
import * as linkPreviews from "../chat/linkPreviews"
import { toolCallerRateLimitStore, toRateLimitKey } from "../rateLimit"
import {
	ESSAY_LINK_PREVIEW,
	LINK_TOPIC_POST_DRAFT_ROW,
	stubTopicPostRoutes,
	toUserApp,
} from "./topicPostsRouteTestFixtures"

// put the connection pool, the Redis client and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// give member-1's rate limit window back once the file's saves are done, so the suite's later route tests keep theirs
afterAll(async () => {
	await toolCallerRateLimitStore.resetKey(toRateLimitKey({ userId: "member-1", clientAddress: null }))
})

// a publish by a client that polls
const toPolledPublish = (pendingWait: "poll" | "final"): Promise<Response> =>
	Promise.resolve(
		toUserApp("member-1").request("/topic-posts/post-1/publish", {
			method: "POST",
			headers: { [PENDING_WAIT_HEADER]: pendingWait },
		}),
	)

test("a client that polls gets a 202 while the page is screened, and one publish screens and counts once", async () => {
	// a screen that ends once the test says so, with no wait between two looks at Redis. a read result leaves Redis
	stubRedisClient()
	const { publishSpy, deleteRedisKeysSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	deleteRedisKeysSpy.mockRestore()
	const countSpy = spyOn(socialLimits, "countSocialWriteToday").mockResolvedValue(true)
	spyOn(linkPreviews, "loadOrFetchLinkPreview").mockResolvedValue(ESSAY_LINK_PREVIEW)

	// the held screen, and a clock that each wait moves on a second
	const pageScreen = Promise.withResolvers<"read" | "unsafe">()
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockReturnValue(pageScreen.promise)
	let now = Date.now()
	spyOn(Date, "now").mockImplementation(() => now)
	const sleepSpy = spyOn(Bun, "sleep").mockImplementation(async () => {
		now += 1_000
	})

	// two polls end before the screen does, and nothing publishes
	const pendingResponse = await toPolledPublish("poll")
	expect([pendingResponse.status, await pendingResponse.json()]).toEqual([202, { status: "pending" }])
	expect((await toPolledPublish("poll")).status).toBe(202)
	expect(publishSpy).not.toHaveBeenCalled()

	// the next poll publishes on the finished screen
	pageScreen.resolve("read")
	sleepSpy.mockImplementation(() => new Promise((resolve) => setImmediate(resolve)))
	expect((await toPolledPublish("poll")).status).toBe(200)
	expect(screenSpy).toHaveBeenCalledTimes(1)
	expect(countSpy).toHaveBeenCalledTimes(1)

	// a later publish screens the page again, and an unsafe page keeps the draft
	screenSpy.mockResolvedValue("unsafe")
	const unsafeResponse = await toPolledPublish("poll")
	expect([unsafeResponse.status, await unsafeResponse.json()]).toEqual([422, { error: "unsafe-page" }])
	expect(countSpy).toHaveBeenCalledTimes(2)
	expect(publishSpy).toHaveBeenCalledTimes(1)
})

test("a screen that outlasts the last request leaves the page unchecked, and without Redis the request waits", async () => {
	// Hold the page screen past the last request.
	stubRedisClient()
	const { publishSpy } = stubTopicPostRoutes(LINK_TOPIC_POST_DRAFT_ROW)
	const pageScreen = Promise.withResolvers<"unsafe">()
	const screenSpy = spyOn(linkTopicPostScreen, "screenLinkTopicPostPage").mockReturnValue(pageScreen.promise)

	// Advance the clock each time the request checks for a result.
	let now = Date.now()
	spyOn(Date, "now").mockImplementation(() => now)
	spyOn(Bun, "sleep").mockImplementation(async () => {
		now += 1_000
	})

	// Check that the request ends without publishing, then finish the screen before replacing Redis.
	try {
		const uncheckedResponse = await toPolledPublish("final")
		expect([uncheckedResponse.status, await uncheckedResponse.json()]).toEqual([422, { error: "unchecked-page" }])
		expect(publishSpy).not.toHaveBeenCalled()
	} finally {
		pageScreen.resolve("unsafe")
		await waitForBackgroundWork()
	}

	// Check that a request without Redis screens the page again.
	stubUnreachableRedisClient()
	expect((await toPolledPublish("poll")).status).toBe(422)
	expect(screenSpy).toHaveBeenCalledTimes(2)
})
