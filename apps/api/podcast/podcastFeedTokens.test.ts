// podcast feed tests: a 304 for a current copy, by its etag or by its modified time, the film feed's items, one feed
// token behind both feed urls, a token's delete clearing both cached feeds, and the feeds that Redis stores by size
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { deletePodcastFeedCache } from "@carlnotes/db/podcastFeedCache"
import * as quotas from "@carlnotes/db/quotas"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as topicPermissions from "@carlnotes/db/topicPermissions"
import * as podcastEpisodeSettings from "@carlnotes/server/podcastEpisodeSettings"
import { Hono } from "hono"
import * as authorization from "../authorization"
import type { PodcastEpisodeRow, TopicRow } from "./podcastEpisodeRows"
import * as podcastFeedBatches from "./podcastFeedBatches"
import { feedEpisodeColumns } from "./podcastFeedBatches"
import {
	deletePodcastFeedToken,
	loadOrCreatePodcastFeedUrls,
	loadRenderedPodcastFeed,
	type RenderedPodcastFeed,
	toPodcastFeedResponse,
} from "./podcastFeedTokens"

// the cover urls in a feed are signed with the app's auth secret
Bun.env.BETTER_AUTH_SECRET ??= "podcast-feed-test-secret"

// every test reads its own empty cache, so no feed comes back from an earlier run
beforeEach(() => {
	stubRedisClient()
})

// put the pool, the Redis client, and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// a rendered feed last changed at a fixed second, behind one route
const renderedPodcastFeed: RenderedPodcastFeed = {
	xml: "<rss/>",
	etag: '"abc"',
	lastModifiedMs: Date.UTC(2026, 9, 1, 9),
}
const app = new Hono().get("/feed.xml", (context) =>
	toPodcastFeedResponse({ context, renderedPodcastFeed, routeHeaders: { "X-Route": "kept" } }),
)

// request the feed with the given conditional headers
function requestFeed(headers: Record<string, string> = {}): Promise<Response> {
	return Promise.resolve(app.request("/feed.xml", { headers }))
}

test("an unconditional request gets the feed with its validators", async () => {
	// the feed's xml with a 200
	const response = await requestFeed()
	expect(response.status).toBe(200)
	expect(await response.text()).toBe("<rss/>")

	// the validators that the next request sends back, the feed's type, and the header that the route passed
	expect(response.headers.get("ETag")).toBe('"abc"')
	expect(response.headers.get("Last-Modified")).toBe("Thu, 01 Oct 2026 09:00:00 GMT")
	expect(response.headers.get("Content-Type")).toBe("application/rss+xml; charset=utf-8")
	expect(response.headers.get("X-Route")).toBe("kept")
})

test("a matching etag is a 304, and a stale etag gets the feed", async () => {
	// the matching etag gets no body
	const currentResponse = await requestFeed({ "If-None-Match": '"abc"' })
	expect(currentResponse.status).toBe(304)
	expect(await currentResponse.text()).toBe("")
	expect((await requestFeed({ "If-None-Match": '"old"' })).status).toBe(200)
})

test("a modified time at or after the feed's last change is a 304, and an earlier time gets the feed", async () => {
	// the second of the feed's last change is current, and the second before it is not
	expect((await requestFeed({ "If-Modified-Since": "Thu, 01 Oct 2026 09:00:00 GMT" })).status).toBe(304)
	expect((await requestFeed({ "If-Modified-Since": "Thu, 01 Oct 2026 08:59:59 GMT" })).status).toBe(200)

	// an etag decides alone if the request sent an etag
	const staleEtagHeaders = { "If-None-Match": '"old"', "If-Modified-Since": "Fri, 02 Oct 2026 09:00:00 GMT" }
	expect((await requestFeed(staleEtagHeaders)).status).toBe(200)
})

// an invite topic, and a published podcast episode of it
const inviteTopic = { id: "topic-1", name: "Coffee", prompt: "", visibility: "invite", imageHash: null } as TopicRow
const toPodcastEpisodeRow = (id: string, episodeNumber: number): PodcastEpisodeRow => ({
	id,
	topicId: "topic-1",
	scanId: `scan-${id}`,
	status: "published",
	kind: "scan",
	title: `Episode ${episodeNumber}`,
	description: null,
	season: 2026,
	episodeNumber,
	audioKey: `audio-${id}`,
	musicBounds: null,
	audioByteSize: 1234,
	durationSeconds: 60,
	listenerCount: 0,
	publishedAt: new Date("2026-10-01T09:00:00Z"),
	imageHash: null,
})

// Return a fresh series of batches on each uncached read.
function feedBatches(rows: PodcastEpisodeRow[]) {
	return async function* () {
		for (let start = 0; start < rows.length; start += 100) {
			yield rows.slice(start, start + 100)
		}
	}
}

function stubFeedBatches(rows: PodcastEpisodeRow[]) {
	return spyOn(podcastFeedBatches, "loadPodcastFeedBatches").mockImplementation(feedBatches(rows))
}

test("the film feed lists only the podcast episodes with a ready film, and the podcast feed lists them all", async () => {
	// Check the SQL that selects the only episode with a ready film.
	spyOn(podcastEpisodeSettings, "isPodcastEpisodeRecordingConfigured").mockReturnValue(true)
	spyOn(quotas, "loadUserAccess").mockResolvedValue({ isAdmin: false } as Awaited<
		ReturnType<typeof quotas.loadUserAccess>
	>)
	spyOn(topicPermissions, "topicSubscriptionStartDate").mockResolvedValue(undefined)
	// Return the ready episode only for a film join.
	const queries = stubConnectionPool(({ text }) => {
		const filmsOnly = text.includes('inner join "topic_videos"')
		return (filmsOnly ? [2] : [2, 1]).map((n) => {
			const episode = toPodcastEpisodeRow(`podcast-episode-${n}`, n)
			// Return the size in the joined projection.
			const row = toSelectionRow(feedEpisodeColumns, { ...episode, publishedAt: episode.publishedAt?.toISOString() })
			return filmsOnly ? [...row, 48_000_000] : row
		})
	})
	const listener = { userId: "listener", token: "token-1" }

	// the film feed has the one film, and the podcast feed has both podcast episodes
	const filmFeed = await loadRenderedPodcastFeed({ topic: inviteTopic, listener, format: "video" })
	expect(filmFeed.xml.match(/<item>/g)).toHaveLength(1)
	expect(filmFeed.xml).toContain('length="48000000"')
	expect(queries[0]?.values).toContain("ready")
	expect(filmFeed.xml).toContain("/api/podcast-feeds/token-1/episodes/podcast-episode-2/video.mp4")
	expect(filmFeed.xml).toContain("/podcast-video-feeds/token-1.xml")
	// Keep both episodes on the audio feed.
	const podcastFeed = await loadRenderedPodcastFeed({ topic: inviteTopic, listener })
	expect(podcastFeed.xml.match(/<item>/g)).toHaveLength(2)
})

test("a listener's podcast feed and film feed share one token, so a reset changes both", async () => {
	// the listener's token, and a topic with a ready film
	spyOn(authorization, "isAllowed").mockResolvedValue(true)
	stubConnectionPool((sentQuery) => {
		if (sentQuery.text.includes('from "topic_videos"')) {
			return [["film-1"]]
		}
		return sentQuery.text.startsWith("select") ? [["token-1"]] : []
	})

	// both urls name the one token
	const podcastFeedUrls = await loadOrCreatePodcastFeedUrls("listener", inviteTopic)
	expect(podcastFeedUrls?.podcastFeedUrl).toEndWith("/podcast-feeds/token-1.xml")
	expect(podcastFeedUrls?.podcastVideoFeedUrl).toEndWith("/podcast-video-feeds/token-1.xml")

	// a topic with no film has no film feed url
	restoreConnectionPool()
	stubConnectionPool((sentQuery) =>
		sentQuery.text.startsWith("select") && !sentQuery.text.includes("videos") ? [["token-1"]] : [],
	)
	expect((await loadOrCreatePodcastFeedUrls("listener", inviteTopic))?.podcastVideoFeedUrl).toBeNull()
})

test("a token's delete clears its cached check and the listener's cached podcast feed and film feed", async () => {
	// the listener's two cached feeds and the token's cached check, beside another listener's feed
	const storedValueByKey = stubRedisClient()

	const listenerKeys = ["gzipped-podcast-feed:topic-1:listener", "gzipped-podcast-video-feed:topic-1:listener"]
	for (const key of [
		...listenerKeys,
		"podcast-feed-token:token-1",
		"gzipped-podcast-video-feed:topic-1:other-listener",
	]) {
		storedValueByKey.set(key, "{}")
	}

	// the delete returns the token's row
	stubConnectionPool((sentQuery) => (sentQuery.text.startsWith("delete") ? [["token-1"]] : []))
	await deletePodcastFeedToken({ topicId: "topic-1", userId: "listener" })
	expect([...storedValueByKey.keys()]).toEqual(["gzipped-podcast-video-feed:topic-1:other-listener"])
})

test.each(["private", "invite"] as const)(
	"a %s Security Topic has no feed url and no feed in either format",
	async (topicVisibility) => {
		// the Security Topic, which is never public, and the podcast episodes a feed would list
		const securityTopic = { ...inviteTopic, visibility: topicVisibility, inspectionKind: "security" as const }
		const loadPublishedRowsSpy = stubFeedBatches([])

		// no url for its owner, and no feed built in either format
		expect(await loadOrCreatePodcastFeedUrls("owner", securityTopic)).toBeNull()
		for (const podcastEpisodeFormat of ["audio", "video"] as const) {
			await expect(
				loadRenderedPodcastFeed({ topic: securityTopic, listener: null, format: podcastEpisodeFormat }),
			).rejects.toThrow("unavailable")
		}
		expect(loadPublishedRowsSpy).not.toHaveBeenCalled()
	},
)

test("Tech Stack feeds ignore earlier cached copies and withhold both formats after a visibility change", async () => {
	// stale feed XML must never supply a title, path or enclosure after a correction
	const cache = stubRedisClient()
	const topic = { ...inviteTopic, visibility: "public" as const, inspectionKind: "upgrades" as const }
	const current = {
		...toPodcastEpisodeRow("podcast-episode-2", 2),
		kind: "inspection" as const,
		scanId: null,
		title: "Updated package",
	}
	const published = stubFeedBatches([current])

	// a public Tech Stack feed is built again over a cached copy in each format
	for (const format of ["audio", "video"] as const) {
		const key = format === "audio" ? "gzipped-podcast-feed:topic-1:public" : "gzipped-podcast-video-feed:topic-1:public"
		cache.set(key, JSON.stringify({ ...renderedPodcastFeed, xml: "restricted-marker" }))
		const result = await loadRenderedPodcastFeed({ topic, listener: null, format })
		expect(result.xml).toContain("Updated package")
		expect(result.xml).not.toContain("restricted-marker")
		expect(cache.get(key)).toContain("restricted-marker")
	}
	// a private inspection has no feed, even if a prior public copy remains in Redis
	const restricted = { ...topic, visibility: "private" as const }
	expect(await loadOrCreatePodcastFeedUrls("owner", restricted)).toBeNull()
	for (const format of ["audio", "video"] as const) {
		await expect(loadRenderedPodcastFeed({ topic: restricted, listener: null, format })).rejects.toThrow("unavailable")
	}
	expect(published).toHaveBeenCalledTimes(2)
})

// a public topic, and its podcast episodes newest first, one published each day before the first
const publicTopic = { ...inviteTopic, visibility: "public" as const }
const toDailyPodcastEpisodeRows = (podcastEpisodeCount: number, firstPublishedAt: Date): PodcastEpisodeRow[] =>
	Array.from({ length: podcastEpisodeCount }, (_, i) => ({
		...toPodcastEpisodeRow(`podcast-episode-${podcastEpisodeCount - i}`, podcastEpisodeCount - i),
		publishedAt: new Date(firstPublishedAt.getTime() - i * 24 * 60 * 60 * 1000),
	}))

test("a feed of 101 podcast episodes is cached, so a second request reads no rows and keeps its etag", async () => {
	// a listener's feed of 101 podcast episodes, requested twice
	const storedValueByKey = stubRedisClient()
	const loadPublishedRowsSpy = stubFeedBatches(toDailyPodcastEpisodeRows(101, new Date("2026-10-01T09:00:00Z")))
	const feedListener = { userId: "listener", token: "token-1" }
	const firstPodcastFeed = await loadRenderedPodcastFeed({ topic: inviteTopic, listener: feedListener })
	const secondPodcastFeed = await loadRenderedPodcastFeed({ topic: inviteTopic, listener: feedListener })

	// the second request reads the listener's own cached feed, with every item and the same validators
	expect(loadPublishedRowsSpy).toHaveBeenCalledTimes(1)
	expect(secondPodcastFeed).toEqual(firstPodcastFeed)
	expect(secondPodcastFeed.xml.match(/<item>/g)).toHaveLength(101)
	expect(storedValueByKey.has("gzipped-podcast-feed:topic-1:listener")).toBe(true)
	expect(storedValueByKey.has("gzipped-podcast-feed:topic-1:public")).toBe(false)
})

test("a feed of 1,000 podcast episodes past 256 KiB of xml is stored compressed and read once", async () => {
	// podcast episodes with long descriptions, requested twice
	const storedValueByKey = stubRedisClient()
	const podcastEpisodeDescription = "Carl and Vienna read the week's findings on espresso grinders. ".repeat(8)
	const loadPublishedRowsSpy = stubFeedBatches(
		toDailyPodcastEpisodeRows(1000, new Date("2026-10-01T09:00:00Z")).map((podcastEpisodeRow) => ({
			...podcastEpisodeRow,
			description: podcastEpisodeDescription,
		})),
	)
	const largePodcastFeed = await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })
	const cachedPodcastFeed = await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })

	// the second request returns the same feed from Redis, which holds fewer bytes than the xml
	expect(Buffer.byteLength(largePodcastFeed.xml)).toBeGreaterThan(256 * 1024)
	expect(cachedPodcastFeed).toEqual(largePodcastFeed)
	expect(cachedPodcastFeed.xml.match(/<item>/g)).toHaveLength(1000)
	expect(loadPublishedRowsSpy).toHaveBeenCalledTimes(1)
	expect(storedValueByKey.get("gzipped-podcast-feed:topic-1:public")?.length).toBeLessThan(256 * 1024)
})

test("a feed whose compressed xml is larger than the byte limit is built for each request", async () => {
	// 300 podcast episodes whose random descriptions do not compress, requested twice
	const storedValueByKey = stubRedisClient()
	const loadPublishedRowsSpy = stubFeedBatches(
		toDailyPodcastEpisodeRows(300, new Date("2026-10-01T09:00:00Z")).map((podcastEpisodeRow) => ({
			...podcastEpisodeRow,
			description: Buffer.from(crypto.getRandomValues(new Uint8Array(1500))).toString("hex"),
		})),
	)
	const largePodcastFeed = await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })
	const rebuiltPodcastFeed = await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })

	// each request builds the feed, the etag and its modified time stay, and only the version is stored
	expect(largePodcastFeed.xml.match(/<item>/g)).toHaveLength(300)
	expect(loadPublishedRowsSpy).toHaveBeenCalledTimes(2)
	expect(rebuiltPodcastFeed.etag).toBe(largePodcastFeed.etag)
	expect(rebuiltPodcastFeed.lastModifiedMs).toBe(largePodcastFeed.lastModifiedMs)
	expect([...storedValueByKey.keys()]).toEqual(["gzipped-podcast-feed:topic-1:public:version"])
})

test("publishing a podcast episode refreshes a cached feed of 101 podcast episodes", async () => {
	// a cached public feed of 101 podcast episodes, which a request reads until a publish
	const loadPublishedRowsSpy = stubFeedBatches(toDailyPodcastEpisodeRows(101, new Date("2026-10-01T09:00:00Z")))
	const cachedPodcastFeed = await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })
	loadPublishedRowsSpy.mockImplementation(feedBatches(toDailyPodcastEpisodeRows(102, new Date("2026-10-02T09:00:00Z"))))
	expect(await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })).toEqual(cachedPodcastFeed)

	// a publish deletes the topic's cached feeds
	stubConnectionPool()
	await deletePodcastFeedCache(publicTopic.id)

	// the next request lists the new podcast episode with a new etag
	const refreshedPodcastFeed = await loadRenderedPodcastFeed({ topic: publicTopic, listener: null })
	expect(loadPublishedRowsSpy).toHaveBeenCalledTimes(2)
	expect(refreshedPodcastFeed.etag).not.toBe(cachedPodcastFeed.etag)
	expect(refreshedPodcastFeed.xml.match(/<item>/g)).toHaveLength(102)
	expect(refreshedPodcastFeed.xml).toContain("Episode 102")
})

test("a gated subscriber's cached feed lists only the podcast episodes published after their subscription", async () => {
	// 101 podcast episodes, and a subscriber whose subscription activated before the newest five
	const podcastEpisodeRows = toDailyPodcastEpisodeRows(101, new Date("2026-10-01T09:00:00Z"))
	const subscriberActivatedAt = new Date("2026-09-26T12:00:00Z")
	spyOn(podcastEpisodeSettings, "isPodcastEpisodeRecordingConfigured").mockReturnValue(true)
	spyOn(quotas, "loadUserAccess").mockResolvedValue({ isAdmin: false } as Awaited<
		ReturnType<typeof quotas.loadUserAccess>
	>)
	spyOn(topicPermissions, "topicSubscriptionStartDate").mockImplementation(async (_topic, userId) =>
		userId === "subscriber" ? subscriberActivatedAt : undefined,
	)

	// the podcast episode read returns the rows published after the gate that the query sends
	const sentQueries = stubConnectionPool((sentQuery) => {
		if (!sentQuery.text.includes('from "episodes"')) {
			return []
		}

		// Apply the activation time before the cursor and batch limit.
		const gatedAfter = sentQuery.text.includes('"published_at" >') ? new Date(String(sentQuery.values[2])) : null
		const before = sentQuery.text.includes('"published_at" <') ? new Date(String(sentQuery.values.at(-4))) : null
		const limit = Number(sentQuery.values.at(-1))
		expect(limit).toBe(100)
		return podcastEpisodeRows
			.filter(
				({ publishedAt }) =>
					publishedAt && (!gatedAfter || publishedAt > gatedAfter) && (!before || publishedAt < before),
			)
			.slice(0, limit)
			.map((podcastEpisodeRow) =>
				toSelectionRow(feedEpisodeColumns, {
					...podcastEpisodeRow,
					publishedAt: podcastEpisodeRow.publishedAt?.toISOString(),
					publishedAtText: podcastEpisodeRow.publishedAt?.toISOString(),
				}),
			)
	})

	// a member's feed and the subscriber's own feed, each requested twice
	const loadListenerPodcastFeed = (userId: string): Promise<RenderedPodcastFeed> =>
		loadRenderedPodcastFeed({ topic: inviteTopic, listener: { userId, token: `token-${userId}` } })
	const memberPodcastFeed = await loadListenerPodcastFeed("member")
	expect(await loadListenerPodcastFeed("member")).toEqual(memberPodcastFeed)
	const subscriberPodcastFeed = await loadListenerPodcastFeed("subscriber")
	expect(await loadListenerPodcastFeed("subscriber")).toEqual(subscriberPodcastFeed)

	// the member's feed lists all 101, the subscriber's lists the newest five, and each listener's feed was read once
	expect(memberPodcastFeed.xml.match(/<item>/g)).toHaveLength(101)
	expect(subscriberPodcastFeed.xml.match(/<item>/g)).toHaveLength(5)
	expect(subscriberPodcastFeed.xml).not.toContain("Episode 96<")
	expect(sentQueries.filter((sentQuery) => sentQuery.text.includes('from "episodes"'))).toHaveLength(3)
})

test("a failed continuation cannot publish a partial feed or its version", async () => {
	// Fail only after the first hundred items have rendered.
	const stored = stubRedisClient()
	spyOn(podcastFeedBatches, "loadPodcastFeedBatches").mockImplementation(async function* () {
		yield toDailyPodcastEpisodeRows(100, new Date("2026-10-01T09:00:00Z"))
		throw new Error("feed interrupted")
	})
	await expect(loadRenderedPodcastFeed({ topic: publicTopic, listener: null })).rejects.toThrow("feed interrupted")
	expect(stored.size).toBe(0)
})

test("a Tech Stack feed of 101 podcast episodes is built for each request", async () => {
	// a public Tech Stack topic's feed, requested twice
	const loadPublishedRowsSpy = stubFeedBatches(toDailyPodcastEpisodeRows(101, new Date("2026-10-01T09:00:00Z")))
	const upgradesTopic = { ...publicTopic, inspectionKind: "upgrades" as const }
	await loadRenderedPodcastFeed({ topic: upgradesTopic, listener: null })
	await loadRenderedPodcastFeed({ topic: upgradesTopic, listener: null })
	expect(loadPublishedRowsSpy).toHaveBeenCalledTimes(2)
})
