// podcast cover tests: a show title's three-line limit, the top band's line, the bands' gradients and palettes over a
// topic image, the url's key, the rendered files' sizes, the one draw that stores both sizes, a stored cover that
// is served with no draw, and a request rejected past the draw limit
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as ffmpeg from "@carlnotes/models/ffmpeg"
import { darkRoast, latte } from "@carlnotes/nightshift/colors"
import {
	toLatestPodcastCoverKey,
	toLatestPodcastCoverPath,
	toPodcastCoverKey,
	toPodcastCoverPath,
} from "@carlnotes/server/podcastCoverPaths"
import { renderAsync } from "@resvg/resvg-js"
import type { CardElement } from "./cardElementPng"
import * as cardElementPngProcess from "./cardElementPngProcess"
import {
	MAX_PODCAST_COVER_BYTES,
	MAX_QUEUED_PODCAST_COVER_DRAWS,
	PodcastCoverBusyError,
	readPodcastCoverChainLength,
	storePodcastEpisodeCovers,
	toCachedPodcastCoverJpeg,
	toPodcastCoverElement,
	toPodcastCoverJpegs,
} from "./podcastCover"
import type { CoverBandTones } from "./podcastCoverBands"

// put the connection pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a cover's key is signed with the app's auth secret
Bun.env.BETTER_AUTH_SECRET ??= "podcast-cover-test-secret"

// a podcast episode's cover with no image of its own or of its topic's
const PODCAST_EPISODE_COVER = {
	kind: "episode" as const,
	id: "podcast-episode-1",
	title: "A quieter grinder",
	topicId: "topic-1",
	topicImageHash: null,
	podcastEpisodeImageHash: null,
	details: "Home espresso · 2026 · E4",
}

// every element of a cover's markup, flattened, so a test can find an element by its children
function toCardElements(cardElement: CardElement): CardElement[] {
	const children = Array.isArray(cardElement.props.children) ? cardElement.props.children : []
	const childElements = children.filter((child): child is CardElement => typeof child !== "string")
	return [cardElement, ...childElements.flatMap((childElement) => toCardElements(childElement))]
}

test("a show title stops at three lines under the top band's line", () => {
	// the elements of a show's cover
	const showCoverElements = toCardElements(
		toPodcastCoverElement(
			{ kind: "show", id: "topic-1", title: "Home espresso", topicId: "topic-1", topicImageHash: null },
			"data:,",
		),
	)

	// the title's element wraps and is limited to three lines
	const titleElement = showCoverElements.find((cardElement) => cardElement.props.children === "Home espresso")
	expect(titleElement?.props.style).toMatchObject({ lineClamp: 3, color: "#332a22" })

	// the top band's two parts in their colors, in a band that starts at the cover's top edge
	const topBandElement = showCoverElements.find((cardElement) => cardElement.props.style?.height === 540)
	expect(topBandElement?.props.style).toMatchObject({ top: 0, alignItems: "center", justifyContent: "center" })
	expect(
		showCoverElements.find((cardElement) => cardElement.props.children === "Coffee Break")?.props.style,
	).toMatchObject({
		color: "#f09050",
	})
	expect(showCoverElements.find((cardElement) => cardElement.props.children === "podcast")?.props.style).toMatchObject({
		color: "#f3e9db",
	})
})

test("a new title, image, or detail line is a new key and a new url, and the same cover is the same one", () => {
	// the same cover under a new title, a new image of its own, and a new detail line
	const podcastCover = PODCAST_EPISODE_COVER
	const changedPodcastCovers = [
		{ ...podcastCover, title: "A louder grinder" },
		{ ...podcastCover, podcastEpisodeImageHash: "0123456789abcdef0123456789abcdef" },
		{ ...podcastCover, details: "Espresso at home · 2026 · E4" },
	]
	for (const changedPodcastCover of changedPodcastCovers) {
		expect(toPodcastCoverKey(changedPodcastCover)).not.toBe(toPodcastCoverKey(podcastCover))
	}
	expect(toPodcastCoverKey({ ...podcastCover })).toBe(toPodcastCoverKey(podcastCover))

	// the path names the kind, the id, the key, and the size
	const coverPath = toPodcastCoverPath(podcastCover, 600)
	expect(coverPath).toBe(`/api/podcast-covers/episode/podcast-episode-1/${toPodcastCoverKey(podcastCover)}-600.jpg`)
})

test("a cover's latest key stays through a new title, image, or detail line, and differs from its current key", () => {
	// the recording podcast episode's cover, then the same podcast episode once it publishes with its own image
	const recordingCover = { ...PODCAST_EPISODE_COVER, details: "Home espresso" }
	const publishedCover = { ...PODCAST_EPISODE_COVER, podcastEpisodeImageHash: "0123456789abcdef0123456789abcdef" }
	expect(toLatestPodcastCoverPath(recordingCover, 600)).toBe(toLatestPodcastCoverPath(publishedCover, 600))

	// the latest key is its own key, and the path names it like the current one
	const latestKey = toLatestPodcastCoverKey("episode", "podcast-episode-1")
	expect(latestKey).not.toBe(toPodcastCoverKey(recordingCover))
	expect(toLatestPodcastCoverPath(recordingCover, 600)).toBe(
		`/api/podcast-covers/episode/podcast-episode-1/${latestKey}-600.jpg`,
	)
})

// the JPEG encoding needs ffmpeg, which the runtime image has and a developer's machine may not
test.skipIf(!Bun.which("ffmpeg"))(
	"a cover renders as a JPEG under the byte limit at both sizes",
	async () => {
		// a plain square in place of the illustration
		const illustrationSvg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="3000"><rect width="3000" height="3000" fill="#e8dcc8"/></svg>'
		const illustrationPng = (await renderAsync(illustrationSvg)).asPng()
		const illustrationDataUri = `data:image/png;base64,${Buffer.from(illustrationPng).toString("base64")}`
		const podcastCover = { ...PODCAST_EPISODE_COVER, title: "FW25 week: reviews, stockists, and the Sondag backstory" }

		// one draw makes both sizes. a JPEG starts with its start-of-image marker
		const drawSpy = spyOn(cardElementPngProcess, "toCardElementPngInChildProcess")
		const coverJpegs = await toPodcastCoverJpegs({ podcastCover, illustrationDataUri })
		expect(drawSpy).toHaveBeenCalledTimes(1)
		for (const size of [3000, 600] as const) {
			expect([coverJpegs[size][0], coverJpegs[size][1]]).toEqual([0xff, 0xd8])
			expect(coverJpegs[size].byteLength).toBeLessThanOrEqual(MAX_PODCAST_COVER_BYTES)
		}
		expect(coverJpegs[600].byteLength).toBeLessThan(coverJpegs[3000].byteLength)
	},
	30_000,
)

// a topic image moves every cover of the topic to a new url, and a cover with none keeps the key it had
test("a topic image's hash is in the key, and a cover with none keeps its old key", () => {
	const podcastCover = {
		kind: "show" as const,
		id: "topic-1",
		title: "Home espresso",
		topicId: "topic-1",
		topicImageHash: null,
	}
	const imageCover = { ...podcastCover, topicImageHash: "0123456789abcdef0123456789abcdef" }
	expect(toPodcastCoverKey(imageCover)).not.toBe(toPodcastCoverKey(podcastCover))
	expect(toPodcastCoverKey({ ...imageCover, topicImageHash: "ffffffffffffffffffffffffffffffff" })).not.toBe(
		toPodcastCoverKey(imageCover),
	)
})

// over a topic image the bands get their gradients, and over the illustration they keep its empty bands
test("the bands sit on gradients over a topic image alone", () => {
	const podcastCover = {
		kind: "show" as const,
		id: "topic-1",
		title: "Home espresso",
		topicId: "topic-1",
		topicImageHash: null,
	}
	const toBandStyles = (bandTones: CoverBandTones | null): unknown[] =>
		toCardElements(toPodcastCoverElement(podcastCover, "data:,", bandTones))
			.map((cardElement) => cardElement.props.style?.backgroundImage)
			.filter(Boolean)
	expect(toBandStyles({ top: "dark", bottom: "light" })).toHaveLength(2)
	expect(toBandStyles(null)).toHaveLength(0)
})

// each band's text is in its tone's palette
test("each band's text takes its tone's palette", () => {
	const coverElements = toCardElements(
		toPodcastCoverElement(
			{ kind: "show", id: "topic-1", title: "Home espresso", topicId: "topic-1", topicImageHash: null },
			"data:,",
			{ top: "light", bottom: "dark" },
		),
	)
	const titleElement = coverElements.find((cardElement) => cardElement.props.children === "Home espresso")
	expect(titleElement?.props.style).toMatchObject({ color: darkRoast.foreground })
	const podcastWordElement = coverElements.find((cardElement) => cardElement.props.children === "podcast")
	expect(podcastWordElement?.props.style).toMatchObject({ color: latte.foreground })
})

// the JPEG encoding needs ffmpeg, and a podcast episode with no image of its own reads its topic's original
test.skipIf(!Bun.which("ffmpeg"))(
	"a podcast episode cover over its topic's image renders as a JPEG under the byte limit",
	async () => {
		// the sample image stands in for the stored original
		const sampleJpeg = new Uint8Array(
			await Bun.file(new URL("./fixtures/home-espresso-lite.jpg", import.meta.url)).arrayBuffer(),
		)
		const getAttachmentBytesSpy = spyOn(store, "getAttachmentBytes").mockResolvedValue(sampleJpeg)
		const podcastCover = { ...PODCAST_EPISODE_COVER, topicImageHash: "0123456789abcdef0123456789abcdef" }
		const coverJpeg = (await toPodcastCoverJpegs({ podcastCover }))[600]
		expect([coverJpeg[0], coverJpeg[1]]).toEqual([0xff, 0xd8])
		expect(coverJpeg.byteLength).toBeLessThanOrEqual(MAX_PODCAST_COVER_BYTES)
		expect(getAttachmentBytesSpy).toHaveBeenCalledWith(
			`topic-images/topic-1/${podcastCover.topicImageHash}/original.jpg`,
		)
		getAttachmentBytesSpy.mockRestore()
	},
	30_000,
)

// a published podcast episode's row as the cover's loader reads it: its title, status, season, number, and image,
// then its Topic's visibility, id, name, and image
const PUBLISHED_EPISODE_ROW = [
	"A quieter grinder",
	"published",
	2026,
	4,
	null,
	"public",
	"topic-1",
	"Home espresso",
	null,
]

// stub storage that holds the given object keys, and return every upload's key
function stubCoverStorage(storedObjectKeys: string[]): string[] {
	const uploadedObjectKeys: string[] = []
	spyOn(store, "attachmentExists").mockImplementation(async (objectKey) => storedObjectKeys.includes(objectKey))
	spyOn(store, "getAttachmentBytes").mockImplementation(async () => new Uint8Array([0xff, 0xd8, 0x01]))

	// an upload stores nothing and is recorded
	spyOn(store, "uploadAttachment").mockImplementation(async (objectKey) => {
		uploadedObjectKeys.push(objectKey)
	})
	return uploadedObjectKeys
}

// the JPEG encoding needs ffmpeg
test.skipIf(!Bun.which("ffmpeg"))(
	"a published podcast episode's cover is drawn once and stored at both sizes, and a stored one is drawn no more",
	async () => {
		// nothing is stored yet, and the draw is the real one
		stubConnectionPool(() => [PUBLISHED_EPISODE_ROW])
		const uploadedObjectKeys = stubCoverStorage([])
		const drawSpy = spyOn(cardElementPngProcess, "toCardElementPngInChildProcess")
		const whenStored = storePodcastEpisodeCovers("podcast-episode-1")

		// the draw counts in the chain while it runs, and leaves it once it has stored both sizes
		await Bun.sleep(50)
		expect(readPodcastCoverChainLength()).toBe(1)
		expect(await whenStored).toBe(true)
		expect(readPodcastCoverChainLength()).toBe(0)
		expect(drawSpy).toHaveBeenCalledTimes(1)
		expect(uploadedObjectKeys.map((objectKey) => objectKey.replace(/^.*-(\d+)\.jpg$/, "$1")).sort()).toEqual([
			"3000",
			"600",
		])
		expect(
			uploadedObjectKeys.every((objectKey) => objectKey.startsWith("podcast-covers/v7/episode/podcast-episode-1/")),
		).toBe(true)

		// with both sizes stored, the step draws nothing and the route reads the stored bytes
		restoreConnectionPool()
		stubConnectionPool(() => [PUBLISHED_EPISODE_ROW])
		mock.restore()
		stubCoverStorage(uploadedObjectKeys)
		const noDrawSpy = spyOn(cardElementPngProcess, "toCardElementPngInChildProcess")
		expect(await storePodcastEpisodeCovers("podcast-episode-1")).toBe(false)

		// the route's read of the same cover returns the stored bytes
		const podcastCover = { ...PODCAST_EPISODE_COVER, details: "Home espresso · 2026 · E4" }
		expect(await toCachedPodcastCoverJpeg(podcastCover, 600)).toEqual(new Uint8Array([0xff, 0xd8, 0x01]))
		expect(noDrawSpy).not.toHaveBeenCalled()
	},
	60_000,
)

test("a podcast episode that is gone, removed, or untitled has no cover to store", async () => {
	// empty storage, and a draw that would be recorded
	const uploadedObjectKeys = stubCoverStorage([])
	const drawSpy = spyOn(cardElementPngProcess, "toCardElementPngInChildProcess")

	// no row, a removed row, and a row with no title each store nothing
	const removedEpisodeRow = PUBLISHED_EPISODE_ROW.with(1, "removed")
	const untitledEpisodeRow = PUBLISHED_EPISODE_ROW.with(0, null)
	for (const podcastEpisodeRows of [[], [removedEpisodeRow], [untitledEpisodeRow]]) {
		restoreConnectionPool()
		stubConnectionPool(() => podcastEpisodeRows)
		expect(await storePodcastEpisodeCovers("podcast-episode-1")).toBe(false)
	}

	// nothing was drawn or uploaded
	expect(drawSpy).not.toHaveBeenCalled()
	expect(uploadedObjectKeys).toEqual([])
})

// stub storage as empty, a draw that takes the given milliseconds, and an encode that returns a small JPEG at once
function stubSlowCoverDraws(drawMs: number): ReturnType<typeof spyOn> {
	stubCoverStorage([])
	spyOn(ffmpeg, "runFfmpeg").mockResolvedValue(new Uint8Array([0xff, 0xd8, 0x02]))
	return spyOn(cardElementPngProcess, "toCardElementPngInChildProcess").mockImplementation(async () => {
		await Bun.sleep(drawMs)
		return new Uint8Array([0x89])
	})
}

test("a request past the draw limit is rejected at once, and two requests for one cover draw it once", async () => {
	// fill the chain with draws of MAX_QUEUED_PODCAST_COVER_DRAWS covers, each taking a tenth of a second
	const drawSpy = stubSlowCoverDraws(100)
	const toPodcastEpisodeCover = (i: number): typeof PODCAST_EPISODE_COVER => ({
		...PODCAST_EPISODE_COVER,
		id: `podcast-episode-${i}`,
	})
	const queuedDraws = Array.from({ length: MAX_QUEUED_PODCAST_COVER_DRAWS }, (_, i) =>
		toCachedPodcastCoverJpeg(toPodcastEpisodeCover(i), 600),
	)
	await Bun.sleep(10)
	expect(readPodcastCoverChainLength()).toBe(MAX_QUEUED_PODCAST_COVER_DRAWS)

	// another cover is rejected before any queued draw finishes, and a queued cover's second request joins its draw
	const rejectedStartMs = performance.now()
	await expect(toCachedPodcastCoverJpeg(toPodcastEpisodeCover(99), 600)).rejects.toBeInstanceOf(PodcastCoverBusyError)
	expect(performance.now() - rejectedStartMs).toBeLessThan(50)
	const joinedDraw = toCachedPodcastCoverJpeg(toPodcastEpisodeCover(0), 3000)

	// every queued draw finishes, each cover drawn once, and the chain empties
	expect(await Promise.all([...queuedDraws, joinedDraw])).toHaveLength(MAX_QUEUED_PODCAST_COVER_DRAWS + 1)
	expect(drawSpy).toHaveBeenCalledTimes(MAX_QUEUED_PODCAST_COVER_DRAWS)
	expect(readPodcastCoverChainLength()).toBe(0)
})
