// give a link Topic Post the stored link preview image of its page, at its publish and after its link changed
import { toLinkTopicPostUrl } from "@carlnotes/contracts/topicPosts"
import type { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { getAttachmentBytes } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"
import { loadLinkPreviewImageByUrl } from "../storedLinkPreviews"
import { toStrictImageModeration } from "../strictImageModeration"
import {
	storeTopicPostImageFiles,
	toContainedTopicImageOriginal,
	toImageWidth,
	toTopicImageUploadType,
} from "../topicImages/topicImageFiles"
import { replaceTopicPostImage, startDrawnTopicPostImageRender } from "./topicPostImageRenders"

// the minimum width in pixels of a link preview image that can become a Topic Post's image
const LINK_TOPIC_POST_IMAGE_MIN_WIDTH = 600

// the Topic Post's id, its kind, the link to the page that gives the image, and the hash of the image before
type LinkTopicPostImageSubject = Pick<typeof topicPosts.$inferSelect, "id" | "kind" | "linkUrl" | "imageHash">

// set if the page's image is the Topic Post's image now, none if the page has no image to use, and superseded if the
// Topic Post's image or link changed meanwhile
type LinkTopicPostImageOutcome = "set" | "none" | "superseded"

// a published Topic Post's ids, its publish time, its link, and its image with the image's origin
type ChangedLinkTopicPostSubject = Pick<
	typeof topicPosts.$inferSelect,
	"id" | "topicId" | "authorUserId" | "publishedAt" | "linkUrl" | "imageHash" | "imageOrigin"
>

/**
 * Replaces the image of a published link Topic Post after its link changed, if the image came from the old page. The
 * new image comes from the new page or is drawn. An image that the author regenerated or uploaded stays. A draft and an
 * unchanged link change nothing.
 */
export async function replaceChangedLinkTopicPostImage(
	topicPost: ChangedLinkTopicPostSubject,
	linkUrl: string | null,
): Promise<void> {
	if (!topicPost.publishedAt || !linkUrl || linkUrl === topicPost.linkUrl || topicPost.imageOrigin !== "linkPreview") {
		return
	}
	// take the new page's image, or start to draw an image if the new page has none to use
	const linkTopicPostImageOutcome = await setLinkTopicPostImage({ ...topicPost, kind: "link", linkUrl })
	if (linkTopicPostImageOutcome === "none") {
		await startDrawnTopicPostImageRender({ ...topicPost, topicPostId: topicPost.id }).catch((error: unknown) => {
			reportError(error, "topic-image", { topicPostId: topicPost.id, step: "link-topic-post-drawn-image" })
		})
	}
}

/**
 * Gives a link Topic Post the link preview image of its page. The image has to be a jpeg, a png or a webp, at least 600
 * pixels wide and clean for the strict image moderation. It shows whole in a 3:2 frame over a blurred copy of itself.
 * Returns set, none if the page has no image to use, or superseded if the Topic Post's image or link changed meanwhile.
 */
export async function setLinkTopicPostImage(topicPost: LinkTopicPostImageSubject): Promise<LinkTopicPostImageOutcome> {
	// a written Topic Post has no page
	const topicPostId = topicPost.id
	const linkUrl = toLinkTopicPostUrl(topicPost)
	if (!linkUrl) {
		return "none"
	}
	try {
		// load the image that the link preview has stored. an unsafe page has no image
		const linkPreviewImage = await loadLinkPreviewImageByUrl(linkUrl)
		if (!linkPreviewImage) {
			return "none"
		}

		// leave out a small image, and an image that is not a jpeg, a png or a webp
		const imageBytes = await getAttachmentBytes(linkPreviewImage.objectKey)
		const imageWidth = toTopicImageUploadType(imageBytes) ? await toImageWidth(imageBytes) : null
		if (!imageWidth || imageWidth < LINK_TOPIC_POST_IMAGE_MIN_WIDTH) {
			return "none"
		}

		// put the whole image in the 3:2 frame over a blurred copy, and check it with the moderation that fails closed
		const containedImageOriginal = await toContainedTopicImageOriginal(imageBytes)
		const imageModeration = await toStrictImageModeration({
			frameJpegs: [containedImageOriginal.jpegBytes],
			subjectKind: "topic post image",
			subjectId: topicPostId,
		})
		if (imageModeration.outcome !== "clean") {
			return "none"
		}

		// store the files under their hash, then make the image the Topic Post's current image
		const storedImageHash = await storeTopicPostImageFiles(topicPostId, containedImageOriginal)
		const isImageReplaced = await replaceTopicPostImage({
			topicPostId,
			renderId: null,
			hash: storedImageHash,
			origin: "linkPreview",
			imagePrompt: null,
			costDollars: 0,
			expectedImageAndLink: { imageHash: topicPost.imageHash, linkUrl },
		})
		return isImageReplaced ? "set" : "superseded"
	} catch (error) {
		reportError(error, "topic-image", { topicPostId, step: "link-topic-post-image" })
		return "none"
	}
}
