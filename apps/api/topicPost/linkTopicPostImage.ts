// a link Topic Post's image from its page's stored link preview image, at publish and after a published Topic Post's
// link change
import { toLinkTopicPostUrl } from "@carlnotes/contracts/topicPosts"
import { getAttachmentBytes } from "@carlnotes/db/store"
import {
	storeTopicPostImageFiles,
	toContainedTopicImageOriginal,
	toImageWidth,
	toTopicImageUploadType,
} from "@carlnotes/pipeline/topicImages/topicImageFiles"
import {
	replaceTopicPostImage,
	startDrawnTopicPostImageRender,
} from "@carlnotes/pipeline/topicPosts/topicPostImageRenders"
import { reportError } from "@carlnotes/server/monitoring"
import { loadLinkPreviewImageByUrl } from "../chat/linkPreviews"
import { toStrictImageModeration } from "../moderation"
import type { TopicPostRow } from "./topicPosts"

// the narrowest link preview image a Topic Post's image is made from
const LINK_TOPIC_POST_IMAGE_MIN_WIDTH = 600

// the Topic Post's id, its kind, the link whose page it takes from, and the image it had before
type LinkTopicPostImageSubject = Pick<TopicPostRow["topicPost"], "id" | "kind" | "linkUrl" | "imageHash">

// whether the page's image became the Topic Post's, the page gave no image to use, or the Topic Post's image or link
// changed while the image was made
type LinkTopicPostImageOutcome = "set" | "none" | "superseded"

// a published Topic Post's ids, its link, and its image with where it came from
type ChangedLinkTopicPostSubject = Pick<
	TopicPostRow["topicPost"],
	"id" | "topicId" | "authorUserId" | "publishedAt" | "linkUrl" | "imageHash" | "imageOrigin"
>

/**
 * Gives a published link Topic Post its new page's image after its link changed, or a drawn one, while its image came
 * from its old page. An image its author regenerated or uploaded stays. A draft and an unchanged link change nothing.
 */
export async function replaceChangedLinkTopicPostImage(
	topicPost: ChangedLinkTopicPostSubject,
	linkUrl: string | null,
): Promise<void> {
	if (!topicPost.publishedAt || !linkUrl || linkUrl === topicPost.linkUrl || topicPost.imageOrigin !== "linkPreview") {
		return
	}
	// the new page's image, or a drawn one if the new page has no usable image
	const linkTopicPostImageOutcome = await setLinkTopicPostImage({ ...topicPost, kind: "link", linkUrl })
	if (linkTopicPostImageOutcome === "none") {
		await startDrawnTopicPostImageRender({ ...topicPost, topicPostId: topicPost.id }).catch((error: unknown) => {
			reportError(error, "topic-image", { topicPostId: topicPost.id, step: "link-topic-post-drawn-image" })
		})
	}
}

/**
 * Makes a link Topic Post's page's link preview image its image: a jpeg, png, or webp at least 600 pixels wide that the
 * strict image moderation finds clean, whole in the 3:2 frame over a blurred copy of itself, with origin linkPreview.
 * A written Topic Post, a miss, a failure, and a Topic Post whose image or link changed meanwhile keep their image.
 */
export async function setLinkTopicPostImage(topicPost: LinkTopicPostImageSubject): Promise<LinkTopicPostImageOutcome> {
	// a written Topic Post has no page
	const topicPostId = topicPost.id
	const linkUrl = toLinkTopicPostUrl(topicPost)
	if (!linkUrl) {
		return "none"
	}
	try {
		// the image the link preview already stored, with no second fetch. an unsafe page never has one
		const linkPreviewImage = await loadLinkPreviewImageByUrl(linkUrl)
		if (!linkPreviewImage) {
			return "none"
		}

		// a small image, and one that is not a jpeg, a png, or a webp, is left for the drawn one
		const imageBytes = await getAttachmentBytes(linkPreviewImage.objectKey)
		const imageWidth = toTopicImageUploadType(imageBytes) ? await toImageWidth(imageBytes) : null
		if (!imageWidth || imageWidth < LINK_TOPIC_POST_IMAGE_MIN_WIDTH) {
			return "none"
		}

		// the whole image in the 3:2 frame over a blurred copy, which the moderation fails closed on
		const original = await toContainedTopicImageOriginal(imageBytes)
		const imageModeration = await toStrictImageModeration({
			frameJpegs: [original.jpegBytes],
			subjectKind: "topic post image",
			subjectId: topicPostId,
		})
		if (imageModeration.outcome !== "clean") {
			return "none"
		}

		// the files under their hash, then the row that makes the image current
		const hash = await storeTopicPostImageFiles(topicPostId, original)
		const isImageReplaced = await replaceTopicPostImage({
			topicPostId,
			renderId: null,
			hash,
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
