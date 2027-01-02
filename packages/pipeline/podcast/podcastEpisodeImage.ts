// a published podcast episode's own image: a scene written from the episode's title, description, topic tags, and
// chapter titles, drawn in the topic image's house style with no text, stored at the topic image's sizes, and billed
// to the podcast episode's billed user with the rest of its cost

import { db } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { deleteStoredObjects } from "@carlnotes/db/store"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { topicImageCostDollars, topicImageModel } from "@carlnotes/models/topicImageModel"
import { and, asc, eq, gt, isNull, lte, sql } from "drizzle-orm"
import {
	deleteDrawnImage,
	renderTopicImageOriginal,
	TopicImageRenderFailure,
	toDrawnImageKey,
} from "../topicImages/renderTopicImageOriginal"
import { storePodcastEpisodeImageFiles, toPodcastEpisodeImageObjectKeys } from "../topicImages/topicImageFiles"
import { writeTopicImageScene } from "../topicImages/writeTopicImageScene"
import { loadPodcastEpisodeImageSceneInput } from "./podcastEpisodeImageRenders"

// why a podcast episode was left without an image: a spent budget or a rejection, which no retry fixes
export class PodcastEpisodeImageRejectedError extends Error {}

// the podcast episode to draw, and whether the platform pays instead of the billed user, as it does for a backfill
type DrawPodcastEpisodeImageOptions = { podcastEpisodeId: string; isPlatformBilled?: boolean }

/**
 * Draws and stores a published podcast episode's image, unless it already has one. A spent budget or a rejection
 * throws a PodcastEpisodeImageRejectedError, and any other failure throws for another attempt.
 */
export async function drawPodcastEpisodeImage({
	podcastEpisodeId,
	isPlatformBilled = false,
}: DrawPodcastEpisodeImageOptions): Promise<void> {
	// read the podcast episode's billed user, status and image
	// an unpublished podcast episode has nothing to draw, so a workflow that outlives its row spends nothing
	const [podcastEpisode] = await db
		.select({
			billedUserId: podcastEpisodes.billedUserId,
			status: podcastEpisodes.status,
			imageHash: podcastEpisodes.imageHash,
		})
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (podcastEpisode?.status !== "published") {
		return
	}

	// one that has an image, or no title yet, has nothing to draw either
	const sceneInput = podcastEpisode.imageHash ? null : await loadPodcastEpisodeImageSceneInput(podcastEpisodeId)
	if (!sceneInput) {
		return
	}

	// write the scene from the podcast episode's own words
	// the billed user's key pays for it, or the master key if the platform pays
	const litellmApiKey = isPlatformBilled ? undefined : await loadOrProvisionUserLiteLLMKey(podcastEpisode.billedUserId)
	const scene = await writeTopicImageScene({ ...sceneInput, litellmApiKey })

	// the original from the scene and the house style. a spent budget and a rejection are final. the drawn bytes are
	// kept under the episode's key, so an attempt after a failed store draws nothing
	const model = topicImageModel()
	const drawnImageKey = toDrawnImageKey("podcast-episode", podcastEpisodeId)
	const original = await renderTopicImageOriginal({
		scene,
		isHouseStyle: true,
		model,
		litellmApiKey,
		drawnImageKey,
	}).catch((error: unknown) => {
		if (error instanceof TopicImageRenderFailure && error.outcome !== "retryable") {
			throw new PodcastEpisodeImageRejectedError(error.message)
		}
		throw error
	})

	// store the files under the original's hash, then save the hash and the cost on the podcast episode
	// the cost is 0 if the platform pays. a podcast episode that already has an image keeps its image
	const hash = await storePodcastEpisodeImageFiles(podcastEpisodeId, original)
	const imageCostDollars = isPlatformBilled ? 0 : topicImageCostDollars(model)
	const updatedRows = await db
		.update(podcastEpisodes)
		.set({
			imageHash: hash,
			imageOrigin: "generated",
			cost: sql`${podcastEpisodes.cost} + ${String(imageCostDollars)}`,
		})
		.where(and(eq(podcastEpisodes.id, podcastEpisodeId), isNull(podcastEpisodes.imageHash)))
		.returning({ id: podcastEpisodes.id })
		.catch(async (error: unknown) => {
			// a failed write leaves no files behind
			await deleteUnusedImageFiles(podcastEpisodeId, hash)
			throw error
		})

	// no row changed: another render stored its image first
	if (updatedRows.length === 0) {
		await deleteUnusedImageFiles(podcastEpisodeId, hash)
	}

	// the episode has its image either way, so the kept bytes go
	await deleteDrawnImage(drawnImageKey)
}

// delete the files stored under a hash, unless the podcast episode's image is under that hash or the podcast episode has
// no image yet, because a retry or another draw of the same original stores the same hash
async function deleteUnusedImageFiles(podcastEpisodeId: string, hash: string): Promise<void> {
	// the hash that the podcast episode's image is under now
	const [podcastEpisode] = await db
		.select({ imageHash: podcastEpisodes.imageHash })
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (podcastEpisode?.imageHash === null) {
		return
	}
	// delete the files of a hash that lost to another image, or of a podcast episode that is gone
	if (podcastEpisode?.imageHash !== hash) {
		await deleteStoredObjects(toPodcastEpisodeImageObjectKeys(podcastEpisodeId, hash))
	}
}

// Preserve the original microseconds and keep undated episodes last.
type ImageCursor = { id: string; publishedAt: string | null }
type ImagePageOptions = { startedAt: Date; after?: ImageCursor; limit?: number }

/** Load one page of published episodes awaiting a cover at the start of this run. */
export async function loadPodcastEpisodeIdsWithoutImage({
	startedAt,
	after,
	limit = 500,
}: ImagePageOptions): Promise<{ ids: string[]; after?: ImageCursor }> {
	const { id, publishedAt, createdAt, status, imageHash } = podcastEpisodes
	const missing = and(eq(status, "published"), isNull(imageHash), lte(createdAt, startedAt))
	const ids: string[] = []
	// Seek dated episodes by the indexed pair and return a timestamp only for the cursor.
	if (after?.publishedAt !== null) {
		const later = after ? sql`(${publishedAt},${id})>(${after.publishedAt}::timestamptz,${after.id})` : undefined
		const cursor = sql<
			string | null
		>`case when row_number() over (order by ${publishedAt},${id})=${limit} then ${publishedAt}::text end`
		// Let the partial index stop the scan at the page boundary.
		const rows = await db
			.select({ id, publishedAt: cursor })
			.from(podcastEpisodes)
			.where(and(missing, lte(publishedAt, startedAt), later))
			.orderBy(asc(publishedAt), asc(id))
			.limit(limit)
		// Advance past failed draws as well as successful ones.
		ids.push(...rows.map((row) => row.id))
		if (ids.length === limit) {
			return { ids, after: rows.at(-1) }
		}
	}
	// Use the remaining space for undated episodes, continuing by ID within that group.
	const laterId = after?.publishedAt === null ? gt(id, after.id) : undefined
	const undated = await db
		.select({ id })
		.from(podcastEpisodes)
		.where(and(missing, isNull(publishedAt), laterId))
		.orderBy(asc(id))
		.limit(limit - ids.length)
	// Continue from the last undated ID if this page is also full.
	ids.push(...undated.map((row) => row.id))
	const lastId = ids.at(-1)
	return { ids, after: ids.length === limit && lastId ? { id: lastId, publishedAt: null } : undefined }
}
