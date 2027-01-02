// give a link Topic Post the stored link preview image of its page, at its publish and after its link changed
import { toLinkTopicPostUrl } from "@carlnotes/contracts/topicPosts"
import { db } from "@carlnotes/db"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { getAttachmentBytes } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"
import { eq } from "drizzle-orm"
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

/** Resolve the current published link in the worker, keeping the URL out of workflow history. */
export async function prepareLinkTopicPostImage(
	topicPostId: string,
	previousImageHash: string | null = null,
	fallbackRenderId?: string,
): Promise<void> {
	// Read the link as published, with the previous hash until replacement.
	const [post] = await db
		.select({
			id: topicPosts.id,
			kind: topicPosts.kind,
			topicId: topicPosts.topicId,
			authorUserId: topicPosts.authorUserId,
			publishedAt: topicPosts.publishedAt,
			linkUrl: topicPosts.linkUrl,
			imageHash: topicPosts.imageHash,
			imageOrigin: topicPosts.imageOrigin,
		})
		.from(topicPosts)
		.where(eq(topicPosts.id, topicPostId))
	// Skip a removed post, a user-supplied image and a retry after a successful replacement.
	if (!post?.publishedAt || post.kind !== "link" || !post.linkUrl) {
		return
	}
	// Keep later replacements and uploads.
	if (post.imageOrigin !== null || post.imageHash !== previousImageHash) {
		return
	}
	// Replace the preview only if the link still matches.
	const outcome = await setLinkTopicPostImage(post)
	// Leave the first publish's fallback until after the summary.
	if (previousImageHash && outcome === "none") {
		await startDrawnTopicPostImageRender({
			topicPostId,
			topicId: post.topicId,
			authorUserId: post.authorUserId,
			renderId: fallbackRenderId,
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
