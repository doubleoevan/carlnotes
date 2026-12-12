// link Topic Post image tests: a clean preview image becomes the Topic Post's image, a flagged, a small, a missing, and
// an unsafe page's image leave the Topic Post with none, a changed link replaces only a page-sourced image, and a Topic
// Post whose image or link changed meanwhile keeps its image
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as topicImageFiles from "@carlnotes/pipeline/topicImages/topicImageFiles"
import * as topicPostImageRenders from "@carlnotes/pipeline/topicPosts/topicPostImageRenders"
import * as linkPreviews from "../chat/linkPreviews"
import * as moderation from "../moderation"
import { replaceChangedLinkTopicPostImage, setLinkTopicPostImage } from "./linkTopicPostImage"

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

// the stubbed steps of the image: the stored preview image, its width, the moderation, and the store and replace
type LinkTopicPostImageStubOptions = {
	hasPreviewImage?: boolean
	imageWidth?: number
	moderationOutcome?: "clean" | "objectionable"
}
// the spies on the moderation, the store, the replace, and the drawn image's render
type LinkTopicPostImageSpies = {
	moderationSpy: ReturnType<typeof spyOn>
	storeSpy: ReturnType<typeof spyOn>
	replaceSpy: ReturnType<typeof spyOn>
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
	spyOn(linkPreviews, "loadLinkPreviewImageByUrl").mockResolvedValue(hasPreviewImage ? linkPreviewImage : null)
	spyOn(store, "getAttachmentBytes").mockResolvedValue(new Uint8Array(ONE_PIXEL_PNG))

	// the width the image decodes at, and the contained original
	spyOn(topicImageFiles, "toImageWidth").mockResolvedValue(imageWidth)
	const original = { jpegBytes: new Uint8Array([1]), width: 1200, height: 800 }
	spyOn(topicImageFiles, "toContainedTopicImageOriginal").mockResolvedValue(original)

	// the moderation's verdict, and the writes a clean image makes
	const imageModeration =
		moderationOutcome === "clean"
			? ({ outcome: "clean" } as const)
			: ({ outcome: "objectionable", category: "sexual" } as const)
	return {
		moderationSpy: spyOn(moderation, "toStrictImageModeration").mockResolvedValue(imageModeration),
		storeSpy: spyOn(topicImageFiles, "storeTopicPostImageFiles").mockResolvedValue("new-hash"),
		replaceSpy: spyOn(topicPostImageRenders, "replaceTopicPostImage").mockResolvedValue(true),
		drawnRenderSpy: spyOn(topicPostImageRenders, "startDrawnTopicPostImageRender").mockResolvedValue("render-1"),
	}
}

test("a clean preview image 600 pixels wide or wider becomes the Topic Post's image with origin linkPreview", async () => {
	const { moderationSpy, replaceSpy } = stubLinkTopicPostImage()
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("set")
	expect(moderationSpy.mock.calls[0]?.[0]).toMatchObject({ subjectKind: "topic post image", subjectId: "post-1" })
	expect(replaceSpy).toHaveBeenCalledWith({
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
	const { storeSpy, replaceSpy } = stubLinkTopicPostImage({ moderationOutcome: "objectionable" })
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(storeSpy).not.toHaveBeenCalled()
	expect(replaceSpy).not.toHaveBeenCalled()
})

test("a preview image under 600 pixels wide is not checked and leaves the Topic Post with no image", async () => {
	const { moderationSpy, replaceSpy } = stubLinkTopicPostImage({ imageWidth: 599 })
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(moderationSpy).not.toHaveBeenCalled()
	expect(replaceSpy).not.toHaveBeenCalled()
})

test("a page with no preview image, and a written Topic Post, leave the Topic Post with no image", async () => {
	const { replaceSpy } = stubLinkTopicPostImage({ hasPreviewImage: false })
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(await setLinkTopicPostImage({ id: "post-2", kind: "written", linkUrl: null, imageHash: null })).toBe("none")
	expect(replaceSpy).not.toHaveBeenCalled()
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
	const bytesSpy = spyOn(store, "getAttachmentBytes")
	const replaceSpy = spyOn(topicPostImageRenders, "replaceTopicPostImage")
	expect(await setLinkTopicPostImage(LINK_TOPIC_POST)).toBe("none")
	expect(bytesSpy).not.toHaveBeenCalled()
	expect(replaceSpy).not.toHaveBeenCalled()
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
	const { replaceSpy, drawnRenderSpy } = stubLinkTopicPostImage()
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, "https://example.com/another-essay")
	expect(replaceSpy).toHaveBeenCalledTimes(1)
	expect(drawnRenderSpy).not.toHaveBeenCalled()
})

test("a changed link to a page with no image to use draws the Topic Post an image in place of the old page's", async () => {
	const { replaceSpy, drawnRenderSpy } = stubLinkTopicPostImage({ hasPreviewImage: false })
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, "https://example.com/another-essay")
	expect(replaceSpy).not.toHaveBeenCalled()
	expect(drawnRenderSpy).toHaveBeenCalledWith({
		...PUBLISHED_LINK_TOPIC_POST,
		topicPostId: "post-1",
	})
})

test("a changed link whose Topic Post's image or link changed while its image was made draws no image", async () => {
	const { replaceSpy, drawnRenderSpy } = stubLinkTopicPostImage()
	replaceSpy.mockResolvedValue(false)
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, "https://example.com/another-essay")
	expect(replaceSpy.mock.calls[0]?.[0]).toMatchObject({
		expectedImageAndLink: { imageHash: "old-hash", linkUrl: "https://example.com/another-essay" },
	})
	expect(drawnRenderSpy).not.toHaveBeenCalled()
})

test("an uploaded or regenerated image stays after a link change, and an unchanged link changes nothing", async () => {
	const { replaceSpy, drawnRenderSpy } = stubLinkTopicPostImage()
	for (const imageOrigin of ["uploaded", "generated"] as const) {
		await replaceChangedLinkTopicPostImage(
			{ ...PUBLISHED_LINK_TOPIC_POST, imageOrigin },
			"https://example.com/another-essay",
		)
	}

	// an unchanged link and a draft change no image either
	await replaceChangedLinkTopicPostImage(PUBLISHED_LINK_TOPIC_POST, PUBLISHED_LINK_TOPIC_POST.linkUrl)
	await replaceChangedLinkTopicPostImage({ ...PUBLISHED_LINK_TOPIC_POST, publishedAt: null }, "https://example.com/b")
	expect(replaceSpy).not.toHaveBeenCalled()
	expect(drawnRenderSpy).not.toHaveBeenCalled()
})
