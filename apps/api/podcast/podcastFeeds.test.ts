// the podcast cover route: a cover rejected for a busy draw chain asks the client to retry, and any other failure is
// not swallowed
import { afterEach, expect, spyOn, test } from "bun:test"
import { PODCAST_COVER_SIZES } from "@carlnotes/contracts/podcastEpisodes"
import * as podcastCoverModule from "@carlnotes/pipeline/podcastCover"
import * as podcastCoverRows from "@carlnotes/pipeline/podcastCoverRows"
import { toPodcastCoverKey } from "@carlnotes/server/podcastCoverPaths"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { podcastFeedsRoute } from "./podcastFeeds"

// the cover urls are signed with the app's auth secret
Bun.env.BETTER_AUTH_SECRET ??= "podcast-feeds-test-secret"

// a public show cover and its url at the first size
const podcastCover = {
	kind: "show" as const,
	id: "topic-1",
	title: "Home espresso",
	topicId: "topic-1",
	topicImageHash: null,
}
const coverUrl = `/podcast-covers/show/topic-1/${toPodcastCoverKey(podcastCover)}-${PODCAST_COVER_SIZES[0]}.jpg`

// the route mounted with an error handler, so that an unhandled failure reads as a 500
const app = new Hono<AppEnv>().route("/", podcastFeedsRoute).onError((_error, context) => context.text("error", 500))

// the spies a test sets, put back after each test
let podcastCoverRowsSpy: ReturnType<typeof spyOn> | undefined
let coverJpegSpy: ReturnType<typeof spyOn> | undefined

afterEach(() => {
	// put back every spied module function
	podcastCoverRowsSpy?.mockRestore()
	coverJpegSpy?.mockRestore()
})

// stub the cover's row read, and the cover draw with the given result
function stubCover(toCoverJpeg: () => Promise<Uint8Array>): void {
	podcastCoverRowsSpy = spyOn(podcastCoverRows, "loadPodcastCover").mockResolvedValue({ podcastCover, isPublic: true })
	coverJpegSpy = spyOn(podcastCoverModule, "toCachedPodcastCoverJpeg").mockImplementation(toCoverJpeg)
}

test("a cover rejected for a busy draw chain answers 503 with Retry-After", async () => {
	// the draw chain is full
	stubCover(() => Promise.reject(new podcastCoverModule.PodcastCoverBusyError()))
	const coverResponse = await app.request(coverUrl)

	// the client is asked to come back in a moment
	expect(coverResponse.status).toBe(503)
	expect(coverResponse.headers.get("Retry-After")).toBe("2")
	expect(await coverResponse.json()).toEqual({ error: "cover busy" })
})

test("a drawn cover is served as a JPEG, and any other draw failure still fails", async () => {
	// a drawn cover is served
	stubCover(() => Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff])))
	const coverResponse = await app.request(coverUrl)
	expect(coverResponse.status).toBe(200)
	expect(coverResponse.headers.get("Content-Type")).toBe("image/jpeg")
	expect([...new Uint8Array(await coverResponse.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff])

	// a failed draw is not mistaken for a busy chain
	coverJpegSpy?.mockRestore()
	coverJpegSpy = spyOn(podcastCoverModule, "toCachedPodcastCoverJpeg").mockRejectedValue(new Error("ffmpeg failed"))
	expect((await app.request(coverUrl)).status).toBe(500)
})
