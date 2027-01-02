// a Topic Post image's scene input, the render a publish starts, and the write that makes a stored image the post's
// current one

import type { StoredTopicImageOrigin } from "@carlnotes/contracts/enums"
import { toHtmlText } from "@carlnotes/contracts/text"
import { type DbTransaction, db } from "@carlnotes/db"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { recordPendingObjectDeletions } from "@carlnotes/db/store"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { topicImageModel } from "@carlnotes/models/topicImageModel"
import {
	purgeEdgeCacheTagsWithDeferredRetry,
	toTopicImageCacheTag,
	toTopicPostCacheTag,
} from "@carlnotes/server/edgePurge"
import { eq, inArray } from "drizzle-orm"
import type { AfterImagePublish } from "../topicImages/imagePublication"
import { toTopicPostImageObjectKeys } from "../topicImages/topicImageFiles"
import {
	recordReplacedImageDeletions,
	startTopicImageRender,
	succeedTopicImageRender,
} from "../topicImages/topicImageRenders"
import type { TopicImageSceneInput } from "../topicImages/writeTopicImageScene"

// how much of a post's text its scene is written from
const MAX_SCENE_POST_CHARS = 2000

/**
 * Returns what a Topic Post's scene is written from: its title, how its text starts, and its Topic's tags, or null
 * for a post with no title. The scene's writer fences every one of them as untrusted.
 */
export async function loadTopicPostImageSceneInput(topicPostId: string): Promise<TopicImageSceneInput | null> {
	// the post with its Topic's tags. a post with no title has no scene
	const [topicPost] = await db
		.select({ title: topicPosts.title, html: topicPosts.html, tags: topics.tags })
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(eq(topicPosts.id, topicPostId))
	if (!topicPost?.title) {
		return null
	}

	// the post's own words stand where a Topic's name and prompt do, and it has no findings
	return {
		topicName: topicPost.title,
		topicPrompt: toHtmlText(topicPost.html).slice(0, MAX_SCENE_POST_CHARS),
		tags: topicPost.tags,
		findingTitles: [],
	}
}

/**
 * Starts the render that draws a published Topic Post its first image, billed to its author. Returns the render's
 * id, or null for a draft, a deleted post, and a post that already has an image.
 */
export async function startTopicPostCreateImageRender(topicPostId: string): Promise<string | null> {
	const [topicPost] = await db
		.select({
			topicId: topicPosts.topicId,
			authorUserId: topicPosts.authorUserId,
			publishedAt: topicPosts.publishedAt,
			imageHash: topicPosts.imageHash,
		})
		.from(topicPosts)
		.where(eq(topicPosts.id, topicPostId))
	if (!topicPost?.publishedAt || topicPost.imageHash) {
		return null
	}
	return startDrawnTopicPostImageRender({ ...topicPost, topicPostId })
}

// the Topic Post a drawn image is for, its Topic, and its author, who is billed
type StartDrawnTopicPostImageRenderOptions = {
	renderId?: string
	topicPostId: string
	topicId: string
	authorUserId: string
}

/**
 * Starts the render that draws a Topic Post an image, billed to its author, which replaces its current image once it
 * is drawn. Returns the render's id.
 */
export function startDrawnTopicPostImageRender({
	topicPostId,
	topicId,
	authorUserId,
	renderId,
}: StartDrawnTopicPostImageRenderOptions): Promise<string> {
	return startTopicImageRender({
		renderId,
		topicId,
		topicPostId,
		userId: authorUserId,
		kind: "create",
		model: topicImageModel(),
	})
}

// a stored image to make a Topic Post's current one: the render that drew it or null for an upload, its hash, its
// origin, the editor's image prompt, and what the render cost
export type ReplaceTopicPostImageOptions = {
	topicPostId: string
	renderId: string | null
	hash: string
	origin: StoredTopicImageOrigin
	imagePrompt: string | null
	costDollars: number
	// the image and the link the caller read before it made this image. a Topic Post whose image or link has changed
	// since keeps its image
	expectedImageAndLink?: { imageHash: string | null; linkUrl: string }
}

/**
 * Makes a stored image the Topic Post's current one, schedules the replaced image's objects for deletion after a
 * grace, closes the render row as succeeded with its cost, and purges a public Topic's Topic Post page at the edge.
 * Returns whether the image is the Topic Post's current one.
 */
export async function replaceTopicPostImage(
	{ topicPostId, renderId, hash, origin, imagePrompt, costDollars, expectedImageAndLink }: ReplaceTopicPostImageOptions,
	afterPublish: AfterImagePublish = (work) => work(),
): Promise<boolean> {
	// swap the image and close its render in one transaction
	const replacedImage = await db.transaction(async (transaction) => {
		// the image this one replaces, and the topic whose visibility decides the edge purge
		const [topicPost] = await transaction
			.select({
				previousHash: topicPosts.imageHash,
				topicId: topics.id,
				visibility: topics.visibility,
				linkUrl: topicPosts.linkUrl,
			})
			.from(topicPosts)
			.innerJoin(topics, eq(topics.id, topicPosts.topicId))
			.where(eq(topicPosts.id, topicPostId))
			.for("no key update", { of: topicPosts })

		// whether the Topic Post's image or link changed since the caller read them
		const isImageOrLinkChanged =
			expectedImageAndLink &&
			(topicPost?.previousHash !== expectedImageAndLink.imageHash ||
				topicPost?.linkUrl !== expectedImageAndLink.linkUrl)

		// a changed Topic Post keeps its image, and the new files go after the grace
		if (isImageOrLinkChanged) {
			if (topicPost?.previousHash !== hash) {
				await recordReplacedImageDeletions(transaction, toTopicPostImageObjectKeys(topicPostId, hash))
			}
			return null
		}

		// the new image is the current one
		await transaction
			.update(topicPosts)
			.set({ imageHash: hash, imageOrigin: origin, imagePrompt, imageUpdatedAt: new Date() })
			.where(eq(topicPosts.id, topicPostId))

		// the replaced objects go after the grace, unless the same bytes came back under the same hash
		if (topicPost?.previousHash && topicPost.previousHash !== hash) {
			await recordReplacedImageDeletions(transaction, toTopicPostImageObjectKeys(topicPostId, topicPost.previousHash))
		}

		// the render that drew it is done
		await succeedTopicImageRender({ transaction, renderId, costDollars })
		return topicPost
	})

	// a kept image, and an image that came back under its own hash, change nothing
	if (!replacedImage) {
		return false
	}
	if (replacedImage.previousHash === hash) {
		return true
	}

	await afterPublish(async () => {
		// the visitor pages that show the post leave the cache. a public topic's post page leaves the edge with the image
		// it showed, and so do the replaced files, which are tagged with the post's topic
		try {
			await clearVisitorPagesOfTopic(replacedImage.topicId)
		} finally {
			// the edge purge runs even if the visitor page clear fails
			if (replacedImage.visibility === "public") {
				const replacedFileTags = replacedImage.previousHash ? [toTopicImageCacheTag(replacedImage.topicId)] : []
				await purgeEdgeCacheTagsWithDeferredRetry(toTopicPostCacheTag(topicPostId), ...replacedFileTags)
			}
		}
	})
	return true
}

/**
 * Clears a Topic Post's current image on the caller's transaction, with the time it changed, and keeps the image's
 * files.
 */
export async function clearTopicPostImages(transaction: DbTransaction, topicPostIds: string[]): Promise<void> {
	await transaction
		.update(topicPosts)
		.set({ imageHash: null, imageOrigin: null, imagePrompt: null, imageUpdatedAt: new Date() })
		.where(inArray(topicPosts.id, topicPostIds))
}

/**
 * Deletes a Topic Post's uploaded image, its hash and its objects, so the post shows no image until the next render
 * lands. Returns whether the current image was an upload.
 */
export async function removeTopicPostImageUpload(topicPostId: string): Promise<boolean> {
	const removedUpload = await db.transaction(async (transaction) => {
		// the current image, which has to be an upload, and whether the post's topic is public
		const [topicPost] = await transaction
			.select({
				hash: topicPosts.imageHash,
				origin: topicPosts.imageOrigin,
				topicId: topics.id,
				visibility: topics.visibility,
			})
			.from(topicPosts)
			.innerJoin(topics, eq(topics.id, topicPosts.topicId))
			.where(eq(topicPosts.id, topicPostId))
			.for("no key update", { of: topicPosts })
		if (!topicPost?.hash || topicPost.origin !== "uploaded") {
			return null
		}

		// the hash goes with its objects
		await clearTopicPostImages(transaction, [topicPostId])
		await recordPendingObjectDeletions({
			handle: transaction,
			objectKeys: toTopicPostImageObjectKeys(topicPostId, topicPost.hash),
		})
		return topicPost
	})

	// the visitor pages that show the post leave the cache, and a public topic's post page and its removed files
	// leave the edge
	if (!removedUpload) {
		return false
	}
	try {
		await clearVisitorPagesOfTopic(removedUpload.topicId)
	} finally {
		// purge a public topic's post page and image from the edge, even if the visitor pages fail to clear
		if (removedUpload.visibility === "public") {
			await purgeEdgeCacheTagsWithDeferredRetry(
				toTopicPostCacheTag(topicPostId),
				toTopicImageCacheTag(removedUpload.topicId),
			)
		}
	}
	return true
}
