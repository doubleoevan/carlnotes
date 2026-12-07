// the checked image a film shows and the still its bookends use
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toStoredJson } from "@carlnotes/db/connectionPoolStub"
import * as storage from "@carlnotes/db/store"
import { toTestImageBytes } from "../resourceImages/resourceImageTestFixtures"
import { loadShownImageStill, loadTopicVideoPodcastEpisode, toShownImage } from "./topicVideoInputs"
import * as videoFrames from "./videoFrames"

afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a film shows its own image, or else its podcast episode's, its topic's, or the podcast card", () => {
	const hashes = { podcastEpisodeId: "episode-1", topicId: "topic-1" }

	// the film's own image wins over the podcast episode's and the topic's
	const ownImage = toShownImage({
		...hashes,
		podcastEpisodeImageHash: "episode-hash",
		topicImageHash: "topic-hash",
		topicVideoImageHash: "film-hash",
	})
	expect(ownImage).toEqual({
		imageHash: "film-hash",
		imageOriginalKey: "episodes/episode-1/video/image-film-hash.jpg",
		imageLargeOriginalKey: "episodes/episode-1/video/image-film-hash-original.jpg",
	})

	// a film with no image of its own shows the podcast episode's, then the topic's
	expect(toShownImage({ ...hashes, podcastEpisodeImageHash: "episode-hash", topicImageHash: "topic-hash" })).toEqual({
		imageHash: "episode-hash",
		imageOriginalKey: "podcast-episode-images/episode-1/episode-hash/original.jpg",
		imageLargeOriginalKey: null,
	})
	expect(
		toShownImage({
			...hashes,
			podcastEpisodeImageHash: null,
			topicImageHash: "topic-hash",
			topicVideoImageHash: null,
		}),
	).toEqual({
		imageHash: "topic-hash",
		imageOriginalKey: "topic-images/topic-1/topic-hash/original.jpg",
		imageLargeOriginalKey: null,
	})

	// with no image anywhere, the podcast card has no stored original
	expect(toShownImage({ ...hashes, podcastEpisodeImageHash: null, topicImageHash: null }).imageOriginalKey).toBeNull()
})

// a film draws no upload whose check has not run, so it shows the next image that is checked
test("a film whose own image is an upload still unchecked shows its podcast episode's image", async () => {
	// a published podcast episode with an image, in the column order the film's read selects, whose film has an
	// unchecked image row. the upload is the film's own image if it is published, and the film has none if it is not
	const podcastEpisodeRow = ["topic-1", "owner-1", "published", "Agents", 2026, 14, "audio.mp3", toStoredJson({})]
	for (const topicVideoImageHash of ["film-upload", null]) {
		stubConnectionPool(({ text }) => {
			if (text.includes('from "unchecked_images"')) {
				return [["topicPodcastEpisodeVideoImage", "film-upload"]]
			}

			// the podcast episode read ends with its own image, its topic's name and image, the film's own image, its kind,
			// and no inspection visuals
			const imageColumns = ["episode-hash", "AI Agents", "topic-hash", topicVideoImageHash, "scan", null]
			return text.includes('from "episodes"') ? [[...podcastEpisodeRow, ...imageColumns]] : []
		})

		// the film shows the podcast episode's image, and the read says an unchecked upload would be shown
		const topicVideoPodcastEpisode = await loadTopicVideoPodcastEpisode("episode-1")
		expect(topicVideoPodcastEpisode?.imageHash).toBe("episode-hash")
		expect(topicVideoPodcastEpisode?.hasUncheckedUpload).toBe(true)
		restoreConnectionPool()
	}
})

test("the intro's still comes from the larger original, or from the film-size jpeg of an existing film", async () => {
	// storage holds the larger original of image-new, and only the film-size jpeg of image-old
	const largeOriginalJpeg = await toTestImageBytes({ width: 2752, height: 1536, picture: 1 })
	const filmSizeJpeg = await toTestImageBytes({ width: 1280, height: 720, picture: 1 })
	const readKeys: string[] = []
	spyOn(storage, "getAttachmentBytes").mockImplementation(async (objectKey: string) => {
		// record each read, then answer by the key
		readKeys.push(objectKey)
		if (objectKey === "image-new-original.jpg") {
			return new Uint8Array(largeOriginalJpeg)
		}
		if (objectKey.endsWith("-original.jpg")) {
			throw new Error("no such object")
		}

		// any other key is a film-size jpeg
		return new Uint8Array(filmSizeJpeg)
	})
	spyOn(videoFrames, "toVideoStillPng").mockImplementation(async (imageBytes: Uint8Array) => imageBytes)
	spyOn(videoFrames, "loadPodcastCardStillPng").mockResolvedValue(new Uint8Array([9]))

	// a new film zooms into its larger original, which holds a zoom to 2
	const newImageKeys = { imageOriginalKey: "image-new.jpg", imageLargeOriginalKey: "image-new-original.jpg" }
	expect(await loadShownImageStill(newImageKeys)).toMatchObject({ zoomLimit: 2, isPodcastCard: false })
	expect(readKeys).toEqual(["image-new-original.jpg"])

	// an existing film has no larger original, so its film-size jpeg is the still
	const oldImageKeys = { imageOriginalKey: "image-old.jpg", imageLargeOriginalKey: "image-old-original.jpg" }
	expect(await loadShownImageStill(oldImageKeys)).toMatchObject({ zoomLimit: 1.25, isPodcastCard: false })

	// a film with no image shows the podcast card
	const noImageKeys = { imageOriginalKey: null, imageLargeOriginalKey: null }
	expect(await loadShownImageStill(noImageKeys)).toMatchObject({ zoomLimit: 1.6, isPodcastCard: true })
})
