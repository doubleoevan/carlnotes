// the image of a link Topic Post: the preview images that it takes, and the changed links that replace it
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as storedLinkPreviews from "../storedLinkPreviews"
import * as strictImageModeration from "../strictImageModeration"
import * as topicImageFiles from "../topicImages/topicImageFiles"
import { replaceChangedLinkTopicPostImage, setLinkTopicPostImage } from "./linkTopicPostImage"
import * as topicPostImageRenders from "./topicPostImageRenders"

// put back the connection pool and every spy after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a one-pixel png, whose bytes read as a png, and the link Topic Post whose image it becomes
const ONE_PIXEL_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
)
const LINK_TOPIC_POST = { id: "post-1", kind: "link", linkUrl: "https://example.com/essay", imageHash: null } as const

// whether the page has a preview image, the image's width in pixels, and what the moderation finds
type LinkTopicPostImageStubOptions = {
	hasPreviewImage?: boolean
	imageWidth?: number
	moderationOutcome?: "clean" | "objectionable"
}
// the spies on the moderation, the store, the replace, and the drawn image's render
type LinkTopicPostImageSpies = {
	moderationSpy: ReturnType<typeof spyOn>
	storeImageFilesSpy: ReturnType<typeof spyOn>
	replaceImageSpy: ReturnType<typeof spyOn>
	drawnRenderSpy: ReturnType<typeof spyOn>
}
// stub the image's steps, and return their spies
function stubLinkTopicPostImage({
	hasPreviewImage = true,
	imageWidth = 1200,
	moderationOutcome = "clean",
}: LinkTopicPostImageStubOptions = {}): LinkTopicPostImageSpies {
	// the preview's stored image and its bytes
	const linkPreviewImage = { objectKey: "link-previews/preview-1/image", contentType: "image/png" }
	spyOn(storedLinkPreviews, "loadLinkPreviewImageByUrl").mockResolvedValue(hasPreviewImage ? linkPreviewImage : null)
	spyOn(store, "getAttachmentBytes").mockResolvedValue(new Uint8Array(ONE_PIXEL_PNG))

	// stub the image's width, and the image in its 3:2 frame
	spyOn(topicImageFiles, "toImageWidth").mockResolvedValue(imageWidth)
	const containedImageOriginal = { jpegBytes: new Uint8Array([1]), width: 1200, height: 800 }
	spyOn(topicImageFiles, "toContainedTopicImageOriginal").mockResolvedValue(containedImageOriginal)

	// the moderation's verdict, and the writes a clean image makes
	const imageModeration =
		moderationOutcome === "clean"
			? ({ outcome: "clean" } as const)
			: ({ outcome: "objectionable", category: "sexual" } as const)
	return {
		moderationSpy: spyOn(strictImageModeration, "toStrictImageModeration").mockResolvedValue(imageModeration),
		storeImageFilesSpy: spyOn(topicImageFiles, "storeTopicPostImageFiles").mockResolvedValue("new-hash"),
		replaceImageSpy: spyOn(topicPostImageRenders, "replaceTopicPostImage").mockResolvedValue(true),
		drawnRenderSpy: spyOn(topicPostImageRenders, "startDrawnTopicPostImageRender").mockResolvedValue("render-1"),
	}
}

test("a clean preview image 600 pixels wide or wider becomes the Topic Post's image with origin linkPreview", async () => {
	const { moderationSpy, replaceImageSpy } = stubLinkTopicPostImage()
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("set")
	expect(moderationSpy.mock.calls[0]?.[0]).toMatchObject({ subjectKind: "topic post image", subjectId: "post-1" })
	expect(replaceImageSpy).toHaveBeenCalledWith({
		topicPostId: "post-1",
		renderId: null,
		hash: "new-hash",
		origin: "linkPreview",
		imagePrompt: null,
		costDollars: 0,
		expectedImageAndLink: { imageHash: null, linkUrl: "https://example.com/essay" },
	})
})

test("a flagged preview image is stored nowhere and leaves the Topic Post with no image", async () => {
	const { storeImageFilesSpy, replaceImageSpy } = stubLinkTopicPostImage({ moderationOutcome: "objectionable" })
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(storeImageFilesSpy).not.toHaveBeenCalled()
	expect(replaceImageSpy).not.toHaveBeenCalled()
})

test("a preview image under 600 pixels wide is not checked and leaves the Topic Post with no image", async () => {
	const { moderationSpy, replaceImageSpy } = stubLinkTopicPostImage({ imageWidth: 599 })
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(moderationSpy).not.toHaveBeenCalled()
	expect(replaceImageSpy).not.toHaveBeenCalled()
})

test("a page with no preview image, and a written Topic Post, leave the Topic Post with no image", async () => {
	const { replaceImageSpy } = stubLinkTopicPostImage({ hasPreviewImage: false })
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(await setLinkTopicPostImage({ id: "post-2", kind: "written", linkUrl: null, imageHash: null })).toBe("none")
	expect(replaceImageSpy).not.toHaveBeenCalled()
})

test("an unsafe Resource's stored preview image is not read and leaves the Topic Post with no image", async () => {
	// the preview row holds an image, and its page's Resource is marked unsafe
	stubConnectionPool(({ text }) => {
		if (text.includes('from "link_previews"')) {
			return [["https://example.com/essay", "link-previews/preview-1/image", "image/png"]]
		}
		return text.includes('from "resources"') ? [["https://example.com/essay"]] : []
	})
	// no image bytes are read and no image replaces the Topic Post's
	const getAttachmentBytesSpy = spyOn(store, "getAttachmentBytes")
	const replaceImageSpy = spyOn(topicPostImageRenders, "replaceTopicPostImage")
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(getAttachmentBytesSpy).not.toHaveBeenCalled()
	expect(replaceImageSpy).not.toHaveBeenCalled()
})

// a published link Topic Post whose image came from its page
const PUBLISHED_LINK_TOPIC_POST = {
	id: "post-1",
	topicId: "topic-1",
	authorUserId: "member-1",
	publishedAt: new Date(),
	linkUrl: "https://example.com/essay",
	imageHash: "old-hash",
	imageOrigin: "linkPreview",
} as const

test("a changed link takes its new page's image while the image came from the old page", async () => {
	const { replaceImageSpy, drawnRenderSpy } = stubLinkTopicPostImage()
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, "https://example.com/another-essay")
	expect(replaceImageSpy).toHaveBeenCalledTimes(1)
	expect(drawnRenderSpy).not.toHaveBeenCalled()
})

test("a changed link to a page with no image to use draws the Topic Post an image in place of the old page's", async () => {
	const { replaceImageSpy, drawnRenderSpy } = stubLinkTopicPostImage({ hasPreviewImage: false })
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, "https://example.com/another-essay")
	expect(replaceImageSpy).not.toHaveBeenCalled()
	expect(drawnRenderSpy).toHaveBeenCalledWith({
		...PUBLISHED_LINK_TOPIC_POST,
		topicPostId: "post-1",
	})
})

test("a changed link whose Topic Post's image or link changed while its image was made draws no image", async () => {
	const { replaceImageSpy, drawnRenderSpy } = stubLinkTopicPostImage()
	replaceImageSpy.mockResolvedValue(false)
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, "https://example.com/another-essay")
	expect(replaceImageSpy.mock.calls[0]?.[0]).toMatchObject({
		expectedImageAndLink: { imageHash: "old-hash", linkUrl: "https://example.com/another-essay" },
	})
	expect(drawnRenderSpy).not.toHaveBeenCalled()
})

test("an uploaded or regenerated image stays after a link change, and an unchanged link changes nothing", async () => {
	const { replaceImageSpy, drawnRenderSpy } = stubLinkTopicPostImage()
	for (const imageOrigin of ["uploaded", "generated"] as const) {
		await replaceChangedLinkTopicPostImage(
			{ ...PUBLISHED_LINK_TOPIC_POST, imageOrigin },
			"https://example.com/another-essay",
		)
	}

	// an unchanged link and a draft change no image either
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, PUBLISHED_LINK_TOPIC_POST.linkUrl)
	await replaceChangedLinkTopicPostImage({ ...PUBLISHED_LINK_TOPIC_POST, publishedAt: null }, "https://example.com/b")
	expect(replaceImageSpy).not.toHaveBeenCalled()
	expect(drawnRenderSpy).not.toHaveBeenCalled()
})
