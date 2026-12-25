// film image generation, billing, publication and removal
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as storage from "@carlnotes/db/store"
import { toTopicVideoImageSizeKeys } from "@carlnotes/db/topicVideoKeys"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import * as litellm from "@carlnotes/models/litellm"
import * as edgePurge from "@carlnotes/server/edgePurge"
import sharp from "sharp"
import * as podcastEpisodeImageRenders from "../podcast/podcastEpisodeImageRenders"
import { toTestImageBytes } from "../resourceImages/resourceImageTestFixtures"
import * as topicImageOriginals from "../topicImages/renderTopicImageOriginal"
import { toTopicImageHash, toTopicImageOriginal } from "../topicImages/topicImageFiles"
import {
	generateTopicVideoImage,
	removeTopicVideoImageUpload,
	replaceTopicVideoImage,
	TOPIC_VIDEO_IMAGE_FORMAT,
} from "./topicVideoImage"
import { stubTopicVideoImageDraw } from "./topicVideoImageTestFixtures"
import * as topicVideoWorkflowClient from "./topicVideoWorkflowClient"

// an original at the film's frame size, and the key its hash names under the film's folder
const ORIGINAL: topicImageOriginals.RenderedTopicImageOriginal = {
	costIncurredAt: new Date("2026-11-12T23:59:59Z"),
	jpegBytes: await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#d6ae87" } })
		.jpeg()
		.toBuffer(),
	width: 1280,
	height: 720,
}
const ORIGINAL_HASH = toTopicImageHash(ORIGINAL.jpegBytes)
const ORIGINAL_KEY = `episodes/episode-1/video/image-${ORIGINAL_HASH}.jpg`

// put the pool and every spy back after each test
beforeEach(() => {
	spyOn(storage, "listStoredObjectKeys").mockResolvedValue([])
})

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// spy the scene's words, the owner's key, the scene writer, the image render, and the upload
function spyImageGeneration(): {
	writeScene: ReturnType<typeof spyOn>
	renderOriginal: ReturnType<typeof spyOn>
	upload: ReturnType<typeof spyOn>
} {
	spyOn(podcastEpisodeImageRenders, "loadPodcastEpisodeImageSceneInput").mockResolvedValue({
		topicName: "Agents that review code",
		topicPrompt: "",
		tags: [],
		findingTitles: [],
	})
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-owner")
	spyOn(topicImageOriginals, "deleteDrawnImage").mockResolvedValue(undefined)
	return {
		...stubTopicVideoImageDraw(ORIGINAL),
		upload: spyOn(storage, "uploadAttachment").mockResolvedValue(undefined),
	}
}

// answer the film read with a film that has no image yet and its podcast episode's owner, and the film row's write
// with the row it changed
function stubTopicVideoWithoutImage(): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		if (text.startsWith("select")) {
			return [[null, "owner-1"]]
		}
		return text.startsWith("update") ? [["film-1"]] : []
	})
}

// the film row's write, which sets the image
function toTopicVideoRowUpdate(sentQueries: SentQuery[]): SentQuery | undefined {
	return sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "topic_videos"'))
}

// the insert that records object keys as pending deletions
function toPendingObjectDeletionInsert(sentQueries: SentQuery[]): SentQuery | undefined {
	return sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "pending_object_deletions"'))
}

test("an upload or a render is center-cropped to 16:9 at the film's frame size", async () => {
	// a tall image with a green band across its middle, between a red top and a blue bottom
	const toBandPng = (color: string): Promise<Buffer> =>
		sharp({ create: { width: 400, height: 300, channels: 3, background: color } })
			.png()
			.toBuffer()
	const tallPng = await sharp({ create: { width: 400, height: 900, channels: 3, background: "#ff0000" } })
		.composite([
			{ input: await toBandPng("#00ff00"), top: 300, left: 0 },
			{ input: await toBandPng("#0000ff"), top: 600, left: 0 },
		])
		.png()
		.toBuffer()

	// the original is the film's frame, as a jpeg
	const original = await toTopicImageOriginal(new Uint8Array(tallPng), TOPIC_VIDEO_IMAGE_FORMAT)
	expect([original.width, original.height]).toEqual([1280, 720])
	expect((await sharp(original.jpegBytes).metadata()).format).toBe("jpeg")

	// the crop kept the middle band alone, from the top row to the bottom row
	const { data, info } = await sharp(original.jpegBytes).raw().toBuffer({ resolveWithObject: true })
	const toPixel = (x: number, y: number): number[] => [
		...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3),
	]
	for (const [red, green, blue] of [toPixel(640, 2), toPixel(640, 360), toPixel(640, 717)]) {
		expect([(red ?? 0) < 60, (green ?? 0) > 200, (blue ?? 0) < 60]).toEqual([true, true, true])
	}
})

test("a first image generation writes a wide scene, generates it in the film house style, and bills the owner", async () => {
	// a film with no image yet, whose podcast episode's owner pays
	const { writeScene, renderOriginal, upload } = spyImageGeneration()
	const sentQueries = stubTopicVideoWithoutImage()
	expect(await generateTopicVideoImage({ podcastEpisodeId: "episode-1" })).toBe(ORIGINAL_HASH)

	// the scene takes the film's framing on the owner's key, and the render is 16:9 at the 2K size on the model that
	// generates that size, with the larger original kept
	expect(writeScene.mock.calls[0]?.[0]).toMatchObject({ litellmApiKey: "sk-owner" })
	expect(writeScene.mock.calls[0]?.[0].framing).toContain("a wide establishing shot")
	expect(renderOriginal.mock.calls[0]?.[0]).toMatchObject({
		scene: expect.any(Function),
		isHouseStyle: true,
		model: "gemini-3.1-flash-image",
		litellmApiKey: "sk-owner",
		format: {
			stylePromptName: "topic-video-image-style",
			aspectRatio: "16:9",
			width: 1280,
			height: 720,
			drawSize: "2K",
			largeOriginalWidth: 2752,
			largeOriginalHeight: 1536,
		},
	})

	// the jpeg lands in the film's folder, and the row takes its hash, its origin, and the 2K image generation's cost
	expect(upload).toHaveBeenCalledWith(ORIGINAL_KEY, ORIGINAL.jpegBytes, "image/jpeg")
	const topicVideoRowUpdate = toTopicVideoRowUpdate(sentQueries)
	expect(topicVideoRowUpdate?.values).toEqual(expect.arrayContaining([ORIGINAL_HASH, "generated"]))
	expect(topicVideoRowUpdate?.values).toContain("0.101000")
	const spends = sentQueries.filter(({ text }) => text.startsWith('insert into "spends"'))
	expect(spends).toHaveLength(1)
	expect(spends[0]?.values).toEqual(
		expect.arrayContaining(["topicVideoImage", "owner-1", "episode-1", 0.101, ORIGINAL.costIncurredAt.toISOString()]),
	)
})

test.each([ORIGINAL_HASH, "different-hash"])(
	"a competing image with hash %s keeps its files and charge",
	async (winningHash) => {
		// a film has no image at the first read but no longer matches at publication
		spyImageGeneration()
		const sentQueries = stubConnectionPool(({ text }) => {
			if (text.includes("for no key update")) {
				return [[winningHash]]
			}
			return text.startsWith("select") ? [[null, "owner-1"]] : []
		})
		// the write only takes a film that still has no image, and nothing is charged
		expect(await generateTopicVideoImage({ podcastEpisodeId: "episode-1" })).toBeNull()
		expect(toTopicVideoRowUpdate(sentQueries)?.text).toContain('"image_hash" is null')
		expect(sentQueries.some(({ text }) => text.startsWith('insert into "spends"'))).toBe(false)

		// the generated files wait for deletion, unless the competing image is the same file
		const pendingObjectDeletion = toPendingObjectDeletionInsert(sentQueries)
		if (winningHash === ORIGINAL_HASH) {
			expect(pendingObjectDeletion).toBeUndefined()
		} else {
			expect(pendingObjectDeletion?.values).toContain(ORIGINAL_KEY)
		}
	},
)

test("a generated image with a larger original stores all six sizes with or without a large original", async () => {
	// an image generation whose original is larger than the film's frame
	const { renderOriginal, upload } = spyImageGeneration()
	const largeOriginalJpegBytes = new Uint8Array([9, 9, 9])
	renderOriginal.mockResolvedValue({ ...ORIGINAL, largeOriginalJpegBytes })
	stubTopicVideoWithoutImage()
	await generateTopicVideoImage({ podcastEpisodeId: "episode-1" })

	// the jpeg at the film's size names the image, and the larger original sits beside it
	const originalKey = `episodes/episode-1/video/image-${ORIGINAL_HASH}-original.jpg`
	expect(upload).toHaveBeenCalledWith(ORIGINAL_KEY, ORIGINAL.jpegBytes, "image/jpeg")
	expect(upload).toHaveBeenCalledWith(originalKey, largeOriginalJpegBytes, "image/jpeg")

	// an original with no larger jpeg, as an existing film's image has, stores one file
	upload.mockClear()
	renderOriginal.mockResolvedValue(ORIGINAL)
	await generateTopicVideoImage({ podcastEpisodeId: "episode-1" })
	expect(upload).toHaveBeenCalledTimes(7)
})

test("a large render or upload keeps a larger original at the film's shape, and a small one keeps none", async () => {
	// a 3000 by 2000 image holds a 16:9 center of 3000 by 1688, so its larger original is the format's 2752 by 1536
	const toPng = (width: number, height: number): Promise<Uint8Array> =>
		toTestImageBytes({ width, height, picture: 1, format: "png" })
	const largeOriginal = await toTopicImageOriginal(await toPng(3000, 2000), TOPIC_VIDEO_IMAGE_FORMAT)
	const largeJpegMetadata = await sharp(largeOriginal.largeOriginalJpegBytes).metadata()
	expect([largeOriginal.width, largeOriginal.height]).toEqual([1280, 720])
	expect([largeJpegMetadata.width, largeJpegMetadata.height]).toEqual([2752, 1536])

	// an image between the two sizes is never enlarged, and one no larger than the frame keeps no larger original
	const middleOriginal = await toTopicImageOriginal(await toPng(1920, 1080), TOPIC_VIDEO_IMAGE_FORMAT)
	const middleJpegMetadata = await sharp(middleOriginal.largeOriginalJpegBytes).metadata()
	expect([middleJpegMetadata.width, middleJpegMetadata.height]).toEqual([1920, 1072])
	const smallOriginal = await toTopicImageOriginal(await toPng(1280, 720), TOPIC_VIDEO_IMAGE_FORMAT)
	expect(smallOriginal.largeOriginalJpegBytes).toBeUndefined()
})

test("a platform-billed image generation runs on the master key and costs the film nothing", async () => {
	// the backfill's image generation for a film with no image yet
	const { writeScene } = spyImageGeneration()
	const sentQueries = stubTopicVideoWithoutImage()
	await generateTopicVideoImage({ podcastEpisodeId: "episode-1", isPlatformBilled: true })
	expect(writeScene.mock.calls[0]?.[0].litellmApiKey).toBeUndefined()
	expect(toTopicVideoRowUpdate(sentQueries)?.values).toContain("0.000000")

	// the image's cost is the platform's: a spends row for the film, with no user
	const platformSpend = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "spends"'))
	expect(platformSpend?.values).toEqual(expect.arrayContaining(["topicVideoImage", "episode-1"]))
	expect(platformSpend?.values).not.toContain("owner-1")
})

test("a film that has its image generates nothing", async () => {
	const { writeScene, renderOriginal } = spyImageGeneration()
	const sentQueries = stubConnectionPool(() => [["film-hash", "owner-1"]])
	expect(await generateTopicVideoImage({ podcastEpisodeId: "episode-1" })).toBeNull()
	expect(writeScene).not.toHaveBeenCalled()
	expect(renderOriginal).not.toHaveBeenCalled()
	expect(toTopicVideoRowUpdate(sentQueries)).toBeUndefined()
})

test("a replaced image stores the new file, schedules the old one for deletion, and starts the film's rebuild", async () => {
	// the film of episode-1, which shows the image hash-old on a private topic
	const upload = spyOn(storage, "uploadAttachment").mockResolvedValue(undefined)
	const pendingDeletions = spyOn(storage, "recordPendingObjectDeletions").mockResolvedValue(undefined)
	const rebuild = spyOn(topicVideoWorkflowClient, "startTopicVideoRebuild").mockResolvedValue(undefined)
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "episode_id"')) {
			return [["episode-1"]]
		}

		// the image the new one replaces, with its topic
		return text.startsWith("select") ? [["hash-old", "topic-1", "private"]] : []
	})

	// an editor's upload replaces it
	const imageHash = await replaceTopicVideoImage({
		topicVideoId: "film-1",
		original: ORIGINAL,
		renderId: null,
		origin: "uploaded",
		imagePrompt: null,
		costDollars: 0,
	})
	expect(imageHash).toBe(ORIGINAL_HASH)
	expect(upload).toHaveBeenCalledWith(ORIGINAL_KEY, ORIGINAL.jpegBytes, "image/jpeg")

	// the row names the upload, the old file goes after the grace, and the intro and sign-off rebuild
	expect(toTopicVideoRowUpdate(sentQueries)?.values).toEqual(expect.arrayContaining([ORIGINAL_HASH, "uploaded"]))
	expect(pendingDeletions.mock.calls[0]?.[0].objectKeys).toEqual([
		"episodes/episode-1/video/image-hash-old.jpg",
		"episodes/episode-1/video/image-hash-old-original.jpg",
		...toTopicVideoImageSizeKeys("episode-1", "hash-old"),
	])
	expect(rebuild).toHaveBeenCalledWith("episode-1")
})

test("a regenerated or uploaded image with a larger original stores both files", async () => {
	// the film of episode-1, which had no image of its own
	const upload = spyOn(storage, "uploadAttachment").mockResolvedValue(undefined)
	spyOn(topicVideoWorkflowClient, "startTopicVideoRebuild").mockResolvedValue(undefined)
	stubConnectionPool(({ text }) => {
		if (text.startsWith('select "episode_id"')) {
			return [["episode-1"]]
		}
		return text.startsWith("select") ? [[null, "topic-1", "private"]] : []
	})

	// an editor's regenerate, generated at the larger size
	const largeOriginalJpegBytes = new Uint8Array([9, 9, 9])
	await replaceTopicVideoImage({
		topicVideoId: "film-1",
		original: { ...ORIGINAL, largeOriginalJpegBytes },
		renderId: null,
		origin: "generated",
		imagePrompt: "a foggy morning over a bridge",
		costDollars: 0.101,
	})
	const originalKey = `episodes/episode-1/video/image-${ORIGINAL_HASH}-original.jpg`
	expect(upload.mock.calls.map((uploadCall) => uploadCall[0])).toEqual([
		ORIGINAL_KEY,
		originalKey,
		...toTopicVideoImageSizeKeys("episode-1", ORIGINAL_HASH),
	])
})

test("removing a film's uploaded image clears its hash, records its files as pending deletions, and returns the film's id", async () => {
	// the film of episode-1 shows an upload on a public topic. the read selects the film's id, the image's hash, its
	// origin, the topic's id, and the topic's visibility
	const purgeEdgeCacheTagSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue(undefined)
	const clearVisitorPagesSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select") ? [["film-1", "hash-upload", "uploaded", "topic-1", "public"]] : [],
	)
	expect(await removeTopicVideoImageUpload("episode-1")).toBe("film-1")

	// the film row loses the image's hash, its origin, and its prompt, by the film's one podcast episode
	const topicVideoRowUpdate = toTopicVideoRowUpdate(sentQueries)
	expect(topicVideoRowUpdate?.text).toContain('set "image_hash" = $1, "image_origin" = $2, "image_prompt" = $3')
	expect(topicVideoRowUpdate?.values.slice(0, 3)).toEqual([null, null, null])
	expect(topicVideoRowUpdate?.values.at(-1)).toBe("episode-1")

	// the jpeg at the film's size and its larger original are recorded as pending deletions
	expect(toPendingObjectDeletionInsert(sentQueries)?.values).toEqual([
		"episodes/episode-1/video/image-hash-upload.jpg",
		"episodes/episode-1/video/image-hash-upload-original.jpg",
		...toTopicVideoImageSizeKeys("episode-1", "hash-upload"),
	])

	// the topic's visitor pages leave the cache, and the public topic's image files leave the edge
	expect(clearVisitorPagesSpy.mock.calls).toEqual([["topic-1"]])
	expect(purgeEdgeCacheTagSpy.mock.calls).toEqual([["topic-image:topic-1"]])
})

test("a film whose image is generated, or that has no image of its own, keeps its row and its files", async () => {
	// a film of a public topic with a generated image, then one with no image of its own
	const purgeEdgeCacheTagSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue(undefined)
	for (const topicVideoImageRow of [
		["film-1", "hash-generated", "generated", "topic-1", "public"],
		["film-1", null, null, "topic-1", "public"],
	]) {
		// the removal reads the film and returns null
		const sentQueries = stubConnectionPool(({ text }) => (text.startsWith("select") ? [topicVideoImageRow] : []))
		expect(await removeTopicVideoImageUpload("episode-1")).toBeNull()

		// nothing is written, and nothing leaves the edge
		expect(toTopicVideoRowUpdate(sentQueries)).toBeUndefined()
		expect(toPendingObjectDeletionInsert(sentQueries)).toBeUndefined()
		expect(sentQueries).toHaveLength(1)
		expect(purgeEdgeCacheTagSpy).not.toHaveBeenCalled()
		restoreConnectionPool()
	}
})
