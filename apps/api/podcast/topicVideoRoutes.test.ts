// the podcast episode film routes: the film and captions urls behind the access check, and the rebuild that a stale
// film starts
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as monthlyBudgetCutoffs from "@carlnotes/db/monthlyBudgetCutoffs"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import * as storage from "@carlnotes/db/store"
import * as topicVideoWorkflowClient from "@carlnotes/pipeline/topicVideo/topicVideoWorkflowClient"
import * as viewerCounts from "../counts/viewerCounts"
import { toSignedInApp } from "../testSession"
import { toPlayToken } from "./playTokens"
import type { PodcastEpisodeRow, TopicRow } from "./podcastEpisodeRows"
import * as episodeRows from "./podcastEpisodeRows"
import { startStaleFilmRebuild, topicVideosRoute } from "./topicVideoRoutes"

// a published podcast episode with no image of its own, and its topic, which shows the image "image-new"
const podcastEpisodeRow: PodcastEpisodeRow = {
	id: "episode-1",
	topicId: "topic-1",
	scanId: "scan-1",
	status: "published",
	kind: "scan",
	title: "Episode",
	description: null,
	season: 2026,
	episodeNumber: 1,
	audioKey: "audio-key",
	musicBounds: null,
	audioByteSize: 1234,
	durationSeconds: 60,
	listenerCount: 0,
	publishedAt: new Date(),
	imageHash: null,
}
const topic = { id: "topic-1", ownerId: "owner", visibility: "private", imageHash: "image-new" } as TopicRow

// the ready film's row in the film read's select order: film, captions, size, the image it was drawn from, its own
// image, null for a film with none, and the user its podcast episode bills, who is not the topic's owner
const toReadyFilmRow = (renderedImageHash: string, imageHash: string | null = null): unknown[] => [
	"films/episode-1/film.mp4",
	"films/episode-1/captions.vtt",
	5678,
	renderedImageHash,
	imageHash,
	"episode-owner",
]
const fileUrl = "https://media.example/file?X-Amz-Signature=private"
const jsonRequest = { headers: { Accept: "application/json" } }

// put the pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// spy the file url, the listen count, the stale film check's slot, which every check takes, the cutoff, and the
// rebuild start
function spyFilmRequest(): { count: ReturnType<typeof spyOn>; rebuild: ReturnType<typeof spyOn> } {
	spyOn(storage, "toPodcastEpisodeFileUrl").mockReturnValue(fileUrl)
	spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(false)
	const count = spyOn(viewerCounts, "countWithinRateLimit").mockResolvedValue(undefined)
	const rebuild = spyOn(topicVideoWorkflowClient, "startTopicVideoRebuild").mockResolvedValue(undefined)
	return { count, rebuild }
}

test("the film url checks access, counts a GET, and returns 404 for a podcast episode without a film", async () => {
	// a podcast episode the user cannot open is a 404 that counts nothing
	const { count } = spyFilmRequest()
	const access = spyOn(episodeRows, "loadAccessiblePodcastEpisode").mockResolvedValue(null)
	stubConnectionPool(() => [toReadyFilmRow("image-new")])
	const app = toSignedInApp(topicVideosRoute, "listener")
	const denied = await app.request("/episodes/episode-1/video.mp4", jsonRequest)
	expect(denied.status).toBe(404)
	expect(denied.headers.get("Cache-Control")).toBe("private, no-store")
	expect(count).not.toHaveBeenCalled()

	// a podcast episode the user can open, with no ready film, is a 404 too
	access.mockResolvedValue({ podcastEpisodeRow, topic })
	restoreConnectionPool()
	stubConnectionPool(() => [])
	expect((await app.request("/episodes/episode-1/video.mp4", jsonRequest)).status).toBe(404)
	expect(count).not.toHaveBeenCalled()
})

test("a ready film returns its signed url, and a HEAD keeps its length without counting a play", async () => {
	// the JSON form names the film's url
	const { count } = spyFilmRequest()
	spyOn(episodeRows, "loadAccessiblePodcastEpisode").mockResolvedValue({ podcastEpisodeRow, topic })
	stubConnectionPool(() => [toReadyFilmRow("image-new")])
	const app = toSignedInApp(topicVideosRoute, "listener")
	const response = await app.request("/episodes/episode-1/video.mp4", jsonRequest)
	expect(response.status).toBe(200)
	expect((await response.json()).videoUrl).toBe(fileUrl)
	expect(count).toHaveBeenCalledTimes(1)

	// a plain GET redirects, and a HEAD returns the film's length and type
	expect((await app.request("/episodes/episode-1/video.mp4")).headers.get("Location")).toBe(fileUrl)
	const head = await app.request("/episodes/episode-1/video.mp4", { method: "HEAD" })
	expect(head.headers.get("Content-Length")).toBe("5678")
	expect(head.headers.get("Content-Type")).toBe("video/mp4")
	expect(count).toHaveBeenCalledTimes(2)

	// the captions url names the captions, and a plain GET returns the captions from this origin
	const captions = await app.request("/episodes/episode-1/captions.vtt", jsonRequest)
	expect((await captions.json()).captionsUrl).toBe(fileUrl)
	const stream = spyOn(storage, "attachmentStream").mockReturnValue(new Response("WEBVTT").body as ReadableStream)
	const captionsFile = await app.request("/episodes/episode-1/captions.vtt")
	expect(captionsFile.headers.get("Content-Type")).toBe("text/vtt; charset=utf-8")
	expect(await captionsFile.text()).toBe("WEBVTT")
	expect(stream).toHaveBeenCalledWith("films/episode-1/captions.vtt")
})

test("a film drawn from an older image starts a rebuild, and the film that plays now is served", async () => {
	// the film shows image-old while the topic shows image-new
	const { rebuild } = spyFilmRequest()
	spyOn(episodeRows, "loadAccessiblePodcastEpisode").mockResolvedValue({ podcastEpisodeRow, topic })
	const sentQueries = stubConnectionPool(() => [toReadyFilmRow("image-old")])
	const app = toSignedInApp(topicVideosRoute, "listener")
	expect((await app.request("/episodes/episode-1/video.mp4", jsonRequest)).status).toBe(200)
	expect(rebuild).toHaveBeenCalledWith("episode-1")

	// the film read joins its podcast episode for the owner, and the cutoff is checked for that owner
	expect(sentQueries[0]?.text).toContain('inner join "episodes" on "episodes"."id" =')
	expect(monthlyBudgetCutoffs.isMonthlyBudgetCutoffPassed).toHaveBeenCalledWith("episode-owner", "podcastEpisodes")
})

test("a current film, or a podcast episode owner past the cutoff, starts no rebuild", async () => {
	// a film drawn from the shown image is current
	const { rebuild } = spyFilmRequest()
	const currentFilm = { renderedImageHash: "image-new", imageHash: null, ownerId: "episode-owner" }
	await startStaleFilmRebuild({ podcastEpisodeRow, topic }, currentFilm)
	expect(rebuild).not.toHaveBeenCalled()

	// a stale film waits while the user its podcast episode bills is past the podcast episode cutoff
	const cutoff = spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(true)
	await startStaleFilmRebuild({ podcastEpisodeRow, topic }, { ...currentFilm, renderedImageHash: "image-old" })
	expect(cutoff).toHaveBeenCalledWith("episode-owner", "podcastEpisodes")
	expect(cutoff).not.toHaveBeenCalledWith("owner", "podcastEpisodes")
	expect(rebuild).not.toHaveBeenCalled()
})

test("a stale film's second request inside the minute runs no spend read and starts no rebuild", async () => {
	// the first check takes the podcast episode's slot, and the second finds the slot held
	const { rebuild } = spyFilmRequest()
	const slot = spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValueOnce(0).mockResolvedValueOnce(30_000)
	const cutoff = spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(true)
	const staleFilm = { renderedImageHash: "image-old", imageHash: null, ownerId: "episode-owner" }
	await startStaleFilmRebuild({ podcastEpisodeRow, topic }, staleFilm)
	await startStaleFilmRebuild({ podcastEpisodeRow, topic }, staleFilm)

	// one spend read for the two requests, under the podcast episode's own key for a minute
	expect(cutoff).toHaveBeenCalledTimes(1)
	expect(rebuild).not.toHaveBeenCalled()
	expect(slot).toHaveBeenCalledWith({ key: "stale-film-check:episode-1", slotMs: 60_000 })

	// a current film takes no slot
	slot.mockClear()
	await startStaleFilmRebuild({ podcastEpisodeRow, topic }, { ...staleFilm, renderedImageHash: "image-new" })
	expect(slot).not.toHaveBeenCalled()
})

test("a film with its own image rebuilds for that image alone, never for its podcast episode's", async () => {
	// the film was drawn from its own image, so the image its topic shows now starts nothing
	const { rebuild } = spyFilmRequest()
	await startStaleFilmRebuild(
		{ podcastEpisodeRow, topic },
		{ renderedImageHash: "film-image", imageHash: "film-image", ownerId: "episode-owner" },
	)
	expect(rebuild).not.toHaveBeenCalled()

	// a regenerate or an upload gave the film a new image, which a play of the stale film rebuilds for
	spyOn(episodeRows, "loadAccessiblePodcastEpisode").mockResolvedValue({ podcastEpisodeRow, topic })
	stubConnectionPool(() => [toReadyFilmRow("film-image", "film-image-new")])
	const app = toSignedInApp(topicVideosRoute, "listener")
	expect((await app.request("/episodes/episode-1/video.mp4", jsonRequest)).status).toBe(200)
	expect(rebuild).toHaveBeenCalledWith("episode-1")
})

test("opaque frames can read captions only with a valid play token and continuing episode access", async () => {
	const original = Bun.env.BETTER_AUTH_SECRET
	Bun.env.BETTER_AUTH_SECRET = "caption-test-secret"
	try {
		// the podcast episode lookup returns an allowed reader until their membership is revoked
		const access = spyOn(episodeRows, "loadAccessiblePodcastEpisode").mockResolvedValue({ podcastEpisodeRow, topic })
		stubConnectionPool(() => [toReadyFilmRow("image-new")])
		spyOn(storage, "attachmentStream").mockImplementation(() => new Blob(["WEBVTT"]).stream())

		// an opaque frame's caption request, with and without a play token
		const app = toSignedInApp(topicVideosRoute, "listener")
		const uri = "/episodes/episode-1/captions.vtt"
		const request = (suffix: string): ReturnType<typeof app.request> =>
			app.request(uri + suffix, { headers: { Origin: "null" } })
		const token = encodeURIComponent(toPlayToken({ podcastEpisodeId: "episode-1", userId: "reader" }))

		// only a valid token opens the captions to the frame
		expect((await request(`?play=${token}`)).headers.get("Access-Control-Allow-Origin")).toBe("null")
		expect((await request("")).headers.has("Access-Control-Allow-Origin")).toBe(false)
		expect((await request("?play=invalid")).status).toBe(404)

		// a revoked membership closes them, token or not
		access.mockResolvedValue(null)
		const denied = await request(`?play=${token}`)
		expect(denied.status).toBe(404)
		expect(denied.headers.has("Access-Control-Allow-Origin")).toBe(false)
	} finally {
		// restore the auth secret for the tests that follow
		if (original === undefined) {
			delete Bun.env.BETTER_AUTH_SECRET
		} else {
			Bun.env.BETTER_AUTH_SECRET = original
		}
	}
})

test("Tech Stack film and captions recheck each private request and never redirect to storage", async () => {
	// a native player opens a film and its captions while membership is current
	const original = Bun.env.BETTER_AUTH_SECRET
	Bun.env.BETTER_AUTH_SECRET = "tech-stack-fixture-only"
	try {
		const { count } = spyFilmRequest()
		const access = spyOn(episodeRows, "loadAccessiblePodcastEpisode").mockResolvedValue({
			podcastEpisodeRow: { ...podcastEpisodeRow, kind: "inspection", scanId: null },
			topic: { ...topic, inspectionKind: "upgrades" },
		})
		const queries = stubConnectionPool(() => [toReadyFilmRow("image-new")])
		const range = spyOn(storage, "attachmentRangeStream").mockImplementation(() => new Blob(["abc"]).stream())
		const stream = spyOn(storage, "attachmentStream").mockImplementation(() => new Blob(["WEBVTT"]).stream())
		const app = toSignedInApp(topicVideosRoute, "listener")
		const paths: string[] = []
		for (const [file, field] of [
			["video.mp4", "videoUrl"],
			["captions.vtt", "captionsUrl"],
		] as const) {
			const response = await app.request(`/episodes/episode-1/${file}`, jsonRequest)
			expect(response.headers.get("Cache-Control")).toBe("private, no-store")
			const url = new URL((await response.json())[field])
			expect(url.searchParams.has("play")).toBe(true)
			paths.push(url.pathname + url.search)
		}
		const seek = { headers: { Range: "bytes=0-2" } }
		const video = await topicVideosRoute.request(paths[0] ?? "", seek)
		expect(video.status).toBe(206)
		expect(await video.text()).toBe("abc")
		expect(await (await topicVideosRoute.request(paths[1] ?? "")).text()).toBe("WEBVTT")

		// a cached player URL cannot reopen any representation or retrieve a length after revocation
		const before = queries.length
		access.mockResolvedValue(null)
		count.mockClear()
		for (const path of paths) {
			for (const init of [seek, jsonRequest, { method: "HEAD" }]) {
				const denied = await topicVideosRoute.request(path, init)
				expect(denied.status).toBe(404)
				expect(denied.headers.get("Cache-Control")).toBe("private, no-store")
				expect(denied.headers.get("Location")).toBeNull()
			}
		}
		expect(queries).toHaveLength(before)
		expect(count).not.toHaveBeenCalled()
		expect(storage.toPodcastEpisodeFileUrl).not.toHaveBeenCalled()
		expect(range).toHaveBeenCalledTimes(1)
		expect(stream).toHaveBeenCalledTimes(1)
	} finally {
		if (original === undefined) {
			delete Bun.env.BETTER_AUTH_SECRET
		} else {
			Bun.env.BETTER_AUTH_SECRET = original
		}
	}
})
