// edge purge tests: a purge that Cloudflare rate limits is sent once more after its wait, rate-limited purges of one
// tag share one background retry, and a failed purge is reported under one fixed message with its tags beside it
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	EDGE_PURGE_FAILED_MESSAGE,
	purgeEdgeCacheTags,
	purgeEdgeCacheTagsAndWait,
	purgeEdgeCacheTagsWithDeferredRetry,
	waitForPendingPurgeRetries,
} from "./edgePurge"
import * as monitoring from "./monitoring"
import { saveEnvSettings } from "./savedEnvSettings"

// the zone and the token a configured purge sends with, put back after each test
const EDGE_PURGE_SETTINGS = { zoneId: "zone-1", apiToken: "token-1" }
const restoreEdgePurgeSettings = saveEnvSettings(["CLOUDFLARE_ZONE_ID", "CLOUDFLARE_API_TOKEN"])

// put the spies and the settings back after each test
afterEach(() => {
	mock.restore()
	restoreEdgePurgeSettings()
})

// a purge request sender that returns the next response for each request, and counts the requests
function toSendPurgeRequest(responses: Response[]): {
	sendPurgeRequest: () => Promise<Response>
	sentCount: () => number
} {
	let sentRequestCount = 0

	// the sender counts each request, and the counter reads the count
	return {
		sendPurgeRequest: async () => {
			sentRequestCount += 1
			return responses.shift() ?? new Response("{}")
		},
		sentCount: () => sentRequestCount,
	}
}

test("a rate-limited purge waits its Retry-After and is sent once more", async () => {
	// a 429 that names a one second wait, then a success
	const { sendPurgeRequest, sentCount } = toSendPurgeRequest([
		new Response("rate limited", { status: 429, headers: { "Retry-After": "1" } }),
		new Response("{}"),
	])
	const startedAt = performance.now()
	const edgePurgeResult = await purgeEdgeCacheTags({ ...EDGE_PURGE_SETTINGS, tags: ["home"] }, sendPurgeRequest)

	// purged on the second request, a second later
	expect(edgePurgeResult).toEqual({ status: "purged" })
	expect(sentCount()).toBe(2)
	expect(performance.now() - startedAt).toBeGreaterThanOrEqual(990)
})

test("a second 429 fails, and nothing else is tried again", async () => {
	// two 429s fail after one retry
	const rateLimited = toSendPurgeRequest([
		new Response("rate limited", { status: 429, headers: { "Retry-After": "0" } }),
		new Response("still rate limited", { status: 429, headers: { "Retry-After": "0" } }),
	])
	expect(await purgeEdgeCacheTags({ ...EDGE_PURGE_SETTINGS, tags: ["home"] }, rateLimited.sendPurgeRequest)).toEqual({
		status: "failed",
		reason: "429 still rate limited",
	})
	expect(rateLimited.sentCount()).toBe(2)

	// another rejection is sent once
	const rejected = toSendPurgeRequest([new Response("bad token", { status: 403 })])
	expect(await purgeEdgeCacheTags({ ...EDGE_PURGE_SETTINGS, tags: ["home"] }, rejected.sendPurgeRequest)).toEqual({
		status: "failed",
		reason: "403 bad token",
	})
	expect(rejected.sentCount()).toBe(1)
})

test("a failed purge is reported under one fixed message, with its tags and its reason beside it", async () => {
	// the purge turned on, and Cloudflare rejecting it
	Bun.env.CLOUDFLARE_ZONE_ID = EDGE_PURGE_SETTINGS.zoneId
	Bun.env.CLOUDFLARE_API_TOKEN = EDGE_PURGE_SETTINGS.apiToken
	spyOn(globalThis, "fetch").mockImplementation(
		(async () => new Response("bad token", { status: 403 })) as unknown as typeof fetch,
	)
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// two purges of different tags report the same message, so they count as one report under the report limit
	await purgeEdgeCacheTagsAndWait("topic:topic-1", "home")
	await purgeEdgeCacheTagsAndWait("user-avatar:user-1")
	expect(reportErrorSpy.mock.calls.map(([error]) => (error as Error).message)).toEqual([
		EDGE_PURGE_FAILED_MESSAGE,
		EDGE_PURGE_FAILED_MESSAGE,
	])
	expect(reportErrorSpy.mock.calls.map(([, , extra]) => extra)).toEqual([
		{ tags: "topic:topic-1, home", reason: "403 bad token" },
		{ tags: "user-avatar:user-1", reason: "403 bad token" },
	])
})

// a fetch stub that answers a 429 naming a minute's wait first and then the given response, and counts its requests,
// with the purge turned on and Bun.sleep held until released
function stubRateLimitedPurge(retryResponse: Response): {
	sentCount: () => number
	sleepSpy: ReturnType<typeof spyOn>
	releaseSleep: () => void
} {
	// the purge turned on, and a 429 followed by the retry's response
	Bun.env.CLOUDFLARE_ZONE_ID = EDGE_PURGE_SETTINGS.zoneId
	Bun.env.CLOUDFLARE_API_TOKEN = EDGE_PURGE_SETTINGS.apiToken
	const { sendPurgeRequest, sentCount } = toSendPurgeRequest([
		new Response("rate limited", { status: 429, headers: { "Retry-After": "60" } }),
		retryResponse,
	])
	spyOn(globalThis, "fetch").mockImplementation(sendPurgeRequest as unknown as typeof fetch)

	// a sleep that waits until the test releases it
	let releaseSleep = (): void => {}
	const sleepSpy = spyOn(Bun, "sleep").mockImplementation(
		() =>
			new Promise<void>((resolve) => {
				releaseSleep = resolve
			}),
	)
	return { sentCount, sleepSpy, releaseSleep: () => releaseSleep() }
}

// whether the promise resolves before the next macrotask
async function isResolvedNow(promise: Promise<unknown>): Promise<boolean> {
	return Promise.race([
		promise.then(() => true),
		new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 0)),
	])
}

test("a deferred rate-limited purge returns at once, and a stopping process waits for its background retry", async () => {
	// the purge returns while the minute's wait is still pending, and the wait for pending retries does not
	const { sentCount, sleepSpy, releaseSleep } = stubRateLimitedPurge(
		new Response("still rate limited", { status: 429 }),
	)
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	expect(await isResolvedNow(purgeEdgeCacheTagsWithDeferredRetry("topic:topic-1", "home"))).toBe(true)
	const pendingRetriesWait = waitForPendingPurgeRetries()
	expect(await isResolvedNow(pendingRetriesWait)).toBe(false)
	expect(sleepSpy).toHaveBeenCalledWith(60_000)
	expect(sentCount()).toBe(1)
	expect(reportErrorSpy).not.toHaveBeenCalled()

	// once the wait ends the retry sends the same tags, its failure is reported with them, and the wait settles
	releaseSleep()
	await pendingRetriesWait
	expect(sentCount()).toBe(2)
	expect(reportErrorSpy.mock.calls.map(([, , reportExtra]) => reportExtra)).toEqual([
		{ tags: "topic:topic-1, home", reason: "429 still rate limited" },
	])
})

test("a rate-limited purge after a deletion waits out the Retry-After once and sends twice before returning", async () => {
	// the purge is still pending while the minute's wait is
	const { sentCount, sleepSpy, releaseSleep } = stubRateLimitedPurge(new Response("{}"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const pendingPurge = purgeEdgeCacheTagsAndWait("home")
	expect(await isResolvedNow(pendingPurge)).toBe(false)
	expect(sentCount()).toBe(1)

	// after the wait it sends once more and returns purged
	releaseSleep()
	await pendingPurge
	expect(sleepSpy).toHaveBeenCalledTimes(1)
	expect(sentCount()).toBe(2)
	expect(reportErrorSpy).not.toHaveBeenCalled()
})

test("rate-limited purges of one tag share one background retry, and a tag with no waiting retry gets its own", async () => {
	// the purge turned on
	Bun.env.CLOUDFLARE_ZONE_ID = EDGE_PURGE_SETTINGS.zoneId
	Bun.env.CLOUDFLARE_API_TOKEN = EDGE_PURGE_SETTINGS.apiToken

	// a Cloudflare that rate limits every purge until the test lifts the limit, and the tags of each sent purge
	let isRateLimited = true
	const sentTagLists: string[][] = []
	spyOn(globalThis, "fetch").mockImplementation((async (_url: string, requestInit: RequestInit) => {
		sentTagLists.push(JSON.parse(String(requestInit.body)).tags)
		return isRateLimited
			? new Response("rate limited", { status: 429, headers: { "Retry-After": "60" } })
			: new Response("{}")
	}) as unknown as typeof fetch)

	// each wait holds until the test releases every wait
	const releaseSleeps: (() => void)[] = []
	const sleepSpy = spyOn(Bun, "sleep").mockImplementation(
		() => new Promise<void>((resolve) => releaseSleeps.push(() => resolve())),
	)
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// a burst of three purges of the home tag, the last beside a topic's tag, waits twice: once for each tag
	await purgeEdgeCacheTagsWithDeferredRetry("home")
	await purgeEdgeCacheTagsWithDeferredRetry("home")
	await purgeEdgeCacheTagsWithDeferredRetry("topic:topic-1", "home")
	expect(sleepSpy).toHaveBeenCalledTimes(2)

	// the limit lifts and the waits end
	isRateLimited = false
	const pendingRetriesWait = waitForPendingPurgeRetries()
	for (const releaseSleep of releaseSleeps) {
		releaseSleep()
	}
	await pendingRetriesWait

	// the retries purge the home tag once and the topic's tag once
	expect(sentTagLists.slice(3)).toEqual([["home"], ["topic:topic-1"]])
	expect(reportErrorSpy).not.toHaveBeenCalled()

	// a tag whose retry was sent waits again on its next rate limit
	isRateLimited = true
	await purgeEdgeCacheTagsWithDeferredRetry("home")
	expect(sleepSpy).toHaveBeenCalledTimes(3)

	// the new retry purges the home tag once its wait ends
	isRateLimited = false
	const nextPendingRetriesWait = waitForPendingPurgeRetries()
	releaseSleeps.at(-1)?.()
	await nextPendingRetriesWait
	expect(sentTagLists.at(-1)).toEqual(["home"])
})

// a rate limit that names a later time than the waiting retry's gets a retry of its own, so its purge is not lost
test("a rate-limited purge that must wait past the waiting retry gets its own retry", async () => {
	// the purge turned on
	Bun.env.CLOUDFLARE_ZONE_ID = EDGE_PURGE_SETTINGS.zoneId
	Bun.env.CLOUDFLARE_API_TOKEN = EDGE_PURGE_SETTINGS.apiToken

	// a Cloudflare that rate limits every purge for 60 seconds until the test lifts the limit, and waits that hold
	let isRateLimited = true
	spyOn(globalThis, "fetch").mockImplementation((async () =>
		isRateLimited
			? new Response("rate limited", { status: 429, headers: { "Retry-After": "60" } })
			: new Response("{}")) as unknown as typeof fetch)
	const releaseSleeps: (() => void)[] = []
	const sleepSpy = spyOn(Bun, "sleep").mockImplementation(
		() => new Promise<void>((resolve) => releaseSleeps.push(() => resolve())),
	)
	spyOn(monitoring, "reportError").mockImplementation(() => {})

	// a purge at the start, and one 59 seconds later whose wait ends after the first retry is sent
	const nowSpy = spyOn(Date, "now").mockReturnValue(1_000_000)
	await purgeEdgeCacheTagsWithDeferredRetry("home-later")
	nowSpy.mockReturnValue(1_059_000)
	await purgeEdgeCacheTagsWithDeferredRetry("home-later")

	// each purge waits for its own retry
	expect(sleepSpy).toHaveBeenCalledTimes(2)

	// the limit lifts and both retries settle
	isRateLimited = false
	const pendingRetriesWait = waitForPendingPurgeRetries()
	for (const releaseSleep of releaseSleeps) {
		releaseSleep()
	}
	await pendingRetriesWait
})
