// what a topic image change leaves behind: the cached podcast feeds that list the old cover urls, and the stored
// covers drawn over the old image, which no feed names once the keys change

import { db } from "@carlnotes/db"
import { deletePodcastFeedCache } from "@carlnotes/db/podcastFeedCache"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { deleteStoredObjects, listStoredObjectKeys } from "@carlnotes/db/store"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { toPodcastCoverObjectKeyPrefix } from "@carlnotes/server/podcastCoverPaths"
import { and, eq, gt, isNull } from "drizzle-orm"

/**
 * Deletes a topic's cached podcast feeds, and starts the delete of the stored covers drawn over its image without
 * waiting for it. The cover keys name the image, so a cover left behind by a failed delete is never served.
 */
export async function forgetTopicCovers(topicId: string): Promise<void> {
	// the feeds first, so no podcast app reads a cover url the next render will not serve
	await deletePodcastFeedCache(topicId)

	// delete the covers without waiting, because the listings grow with the topic's podcast episodes
	void deleteTopicCovers(topicId).catch((error) =>
		reportError(error, "topic-image", { topicId, step: "delete-covers" }),
	)
}

/**
 * Deletes the stored covers drawn over a topic's image: the show cover and the covers of its published podcast episodes
 * with no image of their own. Each is drawn again on its next request.
 */
export async function deleteTopicCovers(topicId: string): Promise<void> {
	// Page the ids without keeping a transaction open during storage requests. A failed listing must precede all deletes.
	const pageSize = 100
	const coverKeys: string[] = []
	let after: string | undefined
	while (true) {
		// page through the matching episodes
		const rows: { id: string }[] = await db
			.select({ id: podcastEpisodes.id })
			.from(podcastEpisodes)
			.where(
				and(
					eq(podcastEpisodes.topicId, topicId),
					eq(podcastEpisodes.status, "published"),
					isNull(podcastEpisodes.imageHash),
					after ? gt(podcastEpisodes.id, after) : undefined,
				),
			)
			.orderBy(podcastEpisodes.id)
			.limit(pageSize)
		// build cover prefixes for the page
		const coverKeyPrefixes = rows.map((row) => toPodcastCoverObjectKeyPrefix("episode", row.id))
		if (!after) {
			coverKeyPrefixes.unshift(toPodcastCoverObjectKeyPrefix("show", topicId))
		}
		// collect the stored keys under those prefixes
		const coverKeysByPrefix = await runWithConcurrency(coverKeyPrefixes, 8, (prefix) => listStoredObjectKeys(prefix))
		for (const keys of coverKeysByPrefix) {
			for (const key of keys) {
				coverKeys.push(key)
			}
		}
		// stop after the last partial page
		if (rows.length < pageSize) {
			break
		}
		after = rows.at(-1)?.id
	}
	// delete the collected objects
	await deleteStoredObjects(coverKeys)
}
