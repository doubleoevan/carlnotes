// a film's own image: a wide scene generated in the film house style and stored beside the film's parts, at the film's
// size for the poster and as a larger original that the intro and the sign-off zoom into. they show it in place of the
// podcast episode's image

import type { TopicImageOrigin } from "@carlnotes/contracts/enums"
import { type DbTransaction, db } from "@carlnotes/db"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { saveTopicVideoWithSpend } from "@carlnotes/db/spends"
import { clearPendingObjectDeletions, recordPendingObjectDeletions, uploadAttachment } from "@carlnotes/db/store"
import { toTopicVideoBilledUserId } from "@carlnotes/db/topicTransfers"
import {
	toTopicVideoImageKey,
	toTopicVideoImageLargeOriginalKey,
	toTopicVideoImageSizeKeys,
} from "@carlnotes/db/topicVideoKeys"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { topicImageCostDollars, topicImageRegenerateModel } from "@carlnotes/models/topicImageModel"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { eq, inArray, isNull } from "drizzle-orm"
import { clearReplacedImageCopies, loadPodcastEpisodeImageSceneInput } from "../podcast/podcastEpisodeImageRenders"
import type { AfterImagePublish } from "../topicImages/imagePublication"
import {
	deleteDrawnImage,
	type RenderedTopicImageOriginal,
	renderTopicImageOriginal,
	TopicImageRenderFailure,
	toDrawnImageKey,
} from "../topicImages/renderTopicImageOriginal"
import { type TopicImageFormat, type TopicImageOriginal, toTopicImageHash } from "../topicImages/topicImageFiles"
import { recordReplacedImageDeletions, succeedTopicImageRender } from "../topicImages/topicImageRenders"
import { type TopicImageSceneInput, writeTopicImageScene } from "../topicImages/writeTopicImageScene"
import { fillTopicVideoImageSizes } from "./topicVideoImageSizes"
import { recordPlatformTopicVideoSpend } from "./topicVideoRows"
import { startTopicVideoRebuild } from "./topicVideoWorkflowClient"
import { VIDEO_HEIGHT, VIDEO_WIDTH } from "./videoFrames"

// the format of a chapter's generated image: the film house style, generated wide, at the film's frame size
export const GENERATED_CHAPTER_IMAGE_FORMAT: TopicImageFormat = {
	stylePromptName: "topic-video-image-style",
	aspectRatio: "16:9",
	width: VIDEO_WIDTH,
	height: VIDEO_HEIGHT,
}

// the format of a film's own image: the same, generated at the 2K size, with the larger original kept for the zoom of
// the intro and the sign-off
export const TOPIC_VIDEO_IMAGE_FORMAT: TopicImageFormat = {
	...GENERATED_CHAPTER_IMAGE_FORMAT,
	drawSize: "2K",
	largeOriginalWidth: 2752,
	largeOriginalHeight: 1536,
}

// the framing a film image's scene takes
export const TOPIC_VIDEO_IMAGE_FRAMING = "a wide establishing shot, with the focal subject in the upper two thirds"

// an image generation gets two attempts, ten seconds apart
const DRAW_ATTEMPTS = 2
const DRAW_RETRY_DELAY_MS = 10 * 1000

// the podcast episode whose film gets its image, and whether the platform pays for it, as the backfill does
type GenerateTopicVideoImageOptions = { podcastEpisodeId: string; isPlatformBilled?: boolean }

/**
 * Draws and stores the image of a podcast episode's film, unless the film already has one, and adds its cost to the
 * film row unless the platform pays. Returns the image's hash, or null if nothing was generated. A failed image
 * generation throws an error.
 */
export async function generateTopicVideoImage({
	podcastEpisodeId,
	isPlatformBilled = false,
}: GenerateTopicVideoImageOptions): Promise<string | null> {
	// the film's image and the user who pays for it
	const [topicVideo] = await db
		.select({ imageHash: topicVideos.imageHash, billedUserId: toTopicVideoBilledUserId() })
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))

	// only a film missing its image needs the episode's scene
	if (!topicVideo || topicVideo.imageHash) {
		return null
	}
	const sceneInput = await loadPodcastEpisodeImageSceneInput(podcastEpisodeId)
	if (!sceneInput) {
		return null
	}

	// the original from a scene of the podcast episode's own words, on the billed user's key or the master key for the
	// platform, on the model that generates at the film image's size. the drawn bytes are kept under the film's key,
	// so a render's next attempt after a failed store draws nothing
	const litellmApiKey = isPlatformBilled ? undefined : await loadOrProvisionUserLiteLLMKey(topicVideo.billedUserId)
	const model = topicImageRegenerateModel()
	const drawnImageKey = toDrawnImageKey("topic-video", podcastEpisodeId)
	const original = await generateTopicVideoImageOriginal({ sceneInput, model, litellmApiKey, drawnImageKey })

	// store the poster before publishing its hash
	const imageHash = await storeTopicVideoImage(podcastEpisodeId, original)
	const { drawSize } = TOPIC_VIDEO_IMAGE_FORMAT
	const dollars = topicImageCostDollars(model, drawSize)
	if (isPlatformBilled) {
		await recordPlatformTopicVideoSpend({ podcastEpisodeId, kind: "topicVideoImage", dollars })
	}

	// publish and bill only the first image
	const objectKeys = toTopicVideoImageObjectKeys(podcastEpisodeId, imageHash)
	const saved = await db.transaction(async (transaction) => {
		const published = await saveTopicVideoWithSpend(
			{
				podcastEpisodeId,
				billedUserId: topicVideo.billedUserId,
				kind: "topicVideoImage",
				dollars: isPlatformBilled ? 0 : dollars,
				costIncurredAt: original.costIncurredAt,
				columns: { imageHash, imageOrigin: "generated" },
				where: isNull(topicVideos.imageHash),
			},
			transaction,
		)
		if (published) {
			await clearPendingObjectDeletions(objectKeys, transaction)
			return true
		}

		// a competing publisher may have used the same cached draw and the same poster keys
		const [film] = await transaction
			.select({ imageHash: topicVideos.imageHash })
			.from(topicVideos)
			.where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))
			.for("no key update")
		// schedule cleanup for a mismatched image
		if (film?.imageHash !== imageHash) {
			await recordReplacedImageDeletions(transaction, objectKeys)
		}
		return false
	})

	// a published poster releases the private draw
	await deleteDrawnImage(drawnImageKey)
	return saved ? imageHash : null
}

// what one image generation reads: the scene's words, the framing its scene takes, which is the film image's if none is
// given, the format, which is the film image's if none is given, the model, the key it bills, or the master key if
// no key is given, and the key its drawn bytes are kept under, if a later attempt should draw nothing
type GenerateImageOriginalOptions = {
	sceneInput: TopicImageSceneInput
	framing?: string
	format?: TopicImageFormat
	model: string
	litellmApiKey?: string
	drawnImageKey?: string
}

/**
 * Draws an image in the film house style in a format, from a scene written in a framing over the given words. A spent
 * budget and a rejection are final, and anything else gets a second attempt before it throws.
 */
export function generateTopicVideoImageOriginal({
	sceneInput,
	framing = TOPIC_VIDEO_IMAGE_FRAMING,
	format = TOPIC_VIDEO_IMAGE_FORMAT,
	model,
	litellmApiKey,
	drawnImageKey,
}: GenerateImageOriginalOptions): Promise<RenderedTopicImageOriginal> {
	// a paid scene is written only for an attempt that needs a fresh draw
	const scene = (): Promise<string> => writeTopicImageScene({ ...sceneInput, framing, litellmApiKey })
	return runWithRetries({
		attempts: DRAW_ATTEMPTS,
		delayMs: DRAW_RETRY_DELAY_MS,
		runAttempt: () =>
			renderTopicImageOriginal({ scene, isHouseStyle: true, model, format, litellmApiKey, drawnImageKey }),
		isRetryable: (error) => !(error instanceof TopicImageRenderFailure) || error.outcome === "retryable",
	})
}

/**
 * Returns what a film image's scene is written from: its podcast episode's title, description, topic tags, and first
 * chapter titles, in the film's framing. Returns null for a film that is gone or a podcast episode with no title.
 */
export async function loadTopicVideoImageSceneInput(topicVideoId: string): Promise<TopicImageSceneInput | null> {
	const podcastEpisodeId = await loadTopicVideoPodcastEpisodeId(topicVideoId)
	const sceneInput = podcastEpisodeId ? await loadPodcastEpisodeImageSceneInput(podcastEpisodeId) : null
	return sceneInput && { ...sceneInput, framing: TOPIC_VIDEO_IMAGE_FRAMING }
}

// a new image for a film: the film, the original, the render that generated it or null for an upload, its origin, the
// editor's image prompt, and what the render cost
export type ReplaceTopicVideoImageOptions = {
	topicVideoId: string
	original: TopicImageOriginal
	renderId: string | null
	origin: TopicImageOrigin
	imagePrompt: string | null
	costDollars: number
}

/**
 * Stores an original as a film's own image, makes it the film's current one, schedules the replaced image for deletion
 * after a grace, closes the render row as succeeded with its cost, and starts the rebuild of the film's intro and
 * sign-off. Returns the image's hash, or null for a film that is gone.
 */
export async function replaceTopicVideoImage({
	topicVideoId,
	original,
	...publishedImage
}: ReplaceTopicVideoImageOptions): Promise<string | null> {
	// the film's podcast episode, which names the image's key
	const podcastEpisodeId = await loadTopicVideoPodcastEpisodeId(topicVideoId)
	if (!podcastEpisodeId) {
		return null
	}

	// the file under its hash, then the row that makes it current
	const imageHash = await storeTopicVideoImage(podcastEpisodeId, original)
	await publishTopicVideoImage({
		topicVideoId,
		podcastEpisodeId,
		imageHash,
		...publishedImage,
	})
	return imageHash
}

// a stored image to make a film's current one: the film and its podcast episode, the image's hash, the render that
// generated it or null for an upload, its origin, the editor's image prompt, and what the render cost
export type PublishTopicVideoImageOptions = Omit<ReplaceTopicVideoImageOptions, "original"> & {
	podcastEpisodeId: string
	imageHash: string
}

/**
 * Makes a stored image the film's current one, schedules the replaced image for deletion after a grace, closes the
 * render row as succeeded with its cost, and starts the rebuild of the film's intro and sign-off.
 */
export async function publishTopicVideoImage(
	{
		topicVideoId,
		podcastEpisodeId,
		imageHash,
		renderId,
		origin,
		imagePrompt,
		costDollars,
	}: PublishTopicVideoImageOptions,
	afterPublish: AfterImagePublish = (work) => work(),
): Promise<void> {
	const replacedImage = await db.transaction(async (transaction) => {
		// the image this one replaces, and the topic whose visibility decides the edge purge
		const [topicVideo] = await transaction
			.select({ previousHash: topicVideos.imageHash, topicId: topics.id, visibility: topics.visibility })
			.from(topicVideos)
			.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
			.leftJoin(topics, eq(topics.id, podcastEpisodes.topicId))
			.where(eq(topicVideos.id, topicVideoId))
			.for("no key update", { of: topicVideos })

		// the new image is the current one
		await transaction
			.update(topicVideos)
			.set({ imageHash, imageOrigin: origin, imagePrompt })
			.where(eq(topicVideos.id, topicVideoId))
		await clearPendingObjectDeletions(toTopicVideoImageObjectKeys(podcastEpisodeId, imageHash), transaction)

		// the replaced image goes after the grace, unless the same bytes came back under the same hash
		if (topicVideo?.previousHash && topicVideo.previousHash !== imageHash) {
			const replacedImageKeys = toTopicVideoImageObjectKeys(podcastEpisodeId, topicVideo.previousHash)
			await recordReplacedImageDeletions(transaction, replacedImageKeys)
		}

		// the render that generated it is done
		await succeedTopicImageRender({ transaction, renderId, costDollars })
		return topicVideo
	})

	await afterPublish(async () => {
		// the topic's visitor pages and a public topic's replaced image leave the caches, after a first image too
		if (replacedImage && replacedImage.previousHash !== imageHash) {
			await clearReplacedImageCopies(replacedImage)
		}

		// the intro and the sign-off are rendered again from the new image. a failed start is reported, and the next play
		// starts the rebuild
		await startTopicVideoRebuild(podcastEpisodeId).catch((error: unknown) => {
			reportError(error, "topic-video", { podcastEpisodeId, step: "rebuild" })
		})
	})
}

/**
 * Clears a film's current image on the caller's transaction, by the film's one podcast episode, and keeps the image's
 * files.
 */
export async function clearTopicVideoImages(transaction: DbTransaction, podcastEpisodeIds: string[]): Promise<void> {
	await transaction
		.update(topicVideos)
		.set({ imageHash: null, imageOrigin: null, imagePrompt: null })
		.where(inArray(topicVideos.podcastEpisodeId, podcastEpisodeIds))
}

/**
 * Deletes a film's uploaded image, its hash and its files, so the poster shows the podcast episode's image until the
 * next render lands. Returns the film's id if its current image was an upload, or null.
 */
export async function removeTopicVideoImageUpload(podcastEpisodeId: string): Promise<string | null> {
	const removedUpload = await db.transaction(async (transaction) => {
		// the film's current image, which has to be an upload, and the topic whose visibility decides the edge purge
		const [topicVideo] = await transaction
			.select({
				id: topicVideos.id,
				imageHash: topicVideos.imageHash,
				imageOrigin: topicVideos.imageOrigin,
				topicId: topics.id,
				visibility: topics.visibility,
			})
			.from(topicVideos)
			.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
			.leftJoin(topics, eq(topics.id, podcastEpisodes.topicId))
			.where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))
			.for("no key update", { of: topicVideos })

		// a film with no image of its own, or a generated one, has no upload to remove
		if (!topicVideo?.imageHash || topicVideo.imageOrigin !== "uploaded") {
			return null
		}

		// the hash goes with its files
		await clearTopicVideoImages(transaction, [podcastEpisodeId])
		await recordPendingObjectDeletions({
			handle: transaction,
			objectKeys: toTopicVideoImageObjectKeys(podcastEpisodeId, topicVideo.imageHash),
		})
		return topicVideo
	})

	// the topic's visitor pages and a public topic's removed image leave the caches
	if (removedUpload) {
		await clearReplacedImageCopies(removedUpload)
	}
	return removedUpload?.id ?? null
}

/**
 * Stores a film image's jpeg at the film's size under its content hash, with its larger original beside it if it has
 * one, and returns the hash.
 */
export async function storeTopicVideoImage(podcastEpisodeId: string, original: TopicImageOriginal): Promise<string> {
	// the jpeg the poster shows, which names the image
	const imageHash = toTopicImageHash(original.jpegBytes)
	const [imageKey, imageOriginalKey] = toTopicVideoImageObjectKeys(podcastEpisodeId, imageHash)
	await uploadAttachment(imageKey, original.jpegBytes, "image/jpeg")

	// the larger original that the intro and the sign-off zoom into
	if (original.largeOriginalJpegBytes) {
		await uploadAttachment(imageOriginalKey, original.largeOriginalJpegBytes, "image/jpeg")
	}
	await fillTopicVideoImageSizes(podcastEpisodeId, imageHash, original.jpegBytes)
	return imageHash
}

/**
 * Returns the keys of a film poster, its larger original and every responsive copy.
 */
export function toTopicVideoImageObjectKeys(
	podcastEpisodeId: string,
	imageHash: string,
): [string, string, ...string[]] {
	return [
		toTopicVideoImageKey(podcastEpisodeId, imageHash),
		toTopicVideoImageLargeOriginalKey(podcastEpisodeId, imageHash),
		...toTopicVideoImageSizeKeys(podcastEpisodeId, imageHash),
	]
}

// the podcast episode of a film row, or null for a film that is gone
async function loadTopicVideoPodcastEpisodeId(topicVideoId: string): Promise<string | null> {
	const [topicVideo] = await db
		.select({ podcastEpisodeId: topicVideos.podcastEpisodeId })
		.from(topicVideos)
		.where(eq(topicVideos.id, topicVideoId))
	return topicVideo?.podcastEpisodeId ?? null
}
