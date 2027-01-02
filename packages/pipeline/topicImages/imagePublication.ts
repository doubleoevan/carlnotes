// Keep publication on its own transaction and release the subject lock before network work.

import { replacePodcastEpisodeImage } from "../podcast/podcastEpisodeImageRenders"
import { replaceTopicPostImage } from "../topicPosts/topicPostImageRenders"
import { publishTopicVideoImage } from "../topicVideo/topicVideoImage"
import type { UncheckedImageHashSubject } from "../uncheckedImages"
import { replaceTopicImage } from "./topicImageRenders"

type ImageWork = () => Promise<void>
export type AfterImagePublish = (work: ImageWork) => void | Promise<void>
export type PublishImage = (image: PublishUploadedImageOptions) => Promise<void>

/** Run the committed image's follow-up even if the surrounding lock transaction fails. */
export async function withImagePublication<Result>(
	runLocked: (publish: PublishImage) => Promise<Result>,
): Promise<Result> {
	// Record the work only after the independent publish transaction commits.
	let followUp: ImageWork | undefined
	const publish: PublishImage = (image) =>
		publishUploadedImage(image, (work) => {
			followUp = work
		})
	// Wait for the lock to be released on both commit and rollback.
	try {
		return await runLocked(publish)
	} finally {
		await followUp?.()
	}
}

// a stored upload to make its subject's current image: what it is for, its content hash, the pixel size of a topic
// image's original, and a film image's film
export type PublishUploadedImageOptions = UncheckedImageHashSubject & {
	imageHash: string
	width?: number
	height?: number
	topicVideoId?: string
}

/**
 * Makes a stored upload its subject's current image, as an upload of its kind that passed its check is. A film's image
 * also starts the rebuild of its intro and sign-off, and a film's image with no film named publishes nothing.
 */
async function publishUploadedImage(
	{ subjectKind, subjectId, imageHash, width, height, topicVideoId }: PublishUploadedImageOptions,
	afterPublish: AfterImagePublish,
): Promise<void> {
	// an upload has no render, no image prompt, and no cost
	const uploadedImageRow = { renderId: null, origin: "uploaded", imagePrompt: null, costDollars: 0 } as const
	switch (subjectKind) {
		// a topic's image becomes its current one at its original's pixel size
		case "topicImage": {
			const topicImageSize = { width: width ?? 0, height: height ?? 0 }
			const topicImageRow = { ...uploadedImageRow, hash: imageHash, ...topicImageSize, scene: null, model: null }
			return replaceTopicImage({ topicId: subjectId, ...topicImageRow }, afterPublish)
		}
		// a podcast episode's and a Topic Post's image become their current ones
		case "podcastEpisodeImage":
			return replacePodcastEpisodeImage(
				{ podcastEpisodeId: subjectId, ...uploadedImageRow, hash: imageHash },
				afterPublish,
			)
		case "topicPostImage":
			await replaceTopicPostImage({ topicPostId: subjectId, ...uploadedImageRow, hash: imageHash }, afterPublish)
			return
		// a film's image also starts the rebuild of its intro and sign-off
		case "topicPodcastEpisodeVideoImage": {
			if (!topicVideoId) {
				return
			}

			// the film, its podcast episode, and the image's hash
			const topicVideoImageRow = { topicVideoId, podcastEpisodeId: subjectId, imageHash }
			return publishTopicVideoImage({ ...topicVideoImageRow, ...uploadedImageRow }, afterPublish)
		}
	}
}
