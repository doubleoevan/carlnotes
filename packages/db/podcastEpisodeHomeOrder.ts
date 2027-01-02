// a podcast episode's and its film's home order on the home page: the release that closes the gap each leaves, for
// one podcast episode, for the films of some podcast episodes, and for every podcast episode and film of a topic

import { and, inArray, isNotNull, type SQLWrapper } from "drizzle-orm"
import { releaseHomeOrder, releaseHomeOrders, releaseTopicHomeOrders } from "./homeOrder"
import { type DbHandle, db } from "./index"
import { podcastEpisodes, topicVideos } from "./schema/podcast"

/**
 * Clears a podcast episode's home order and moves everything below it up one. Returns whether it had one.
 */
export async function releasePodcastEpisodeHomeOrder(
	podcastEpisodeId: string,
	handle: DbHandle = db,
): Promise<boolean> {
	return releaseHomeOrder({ table: podcastEpisodes, id: podcastEpisodeId, handle })
}

/**
 * Clears the home order of the films of the given podcast episodes, and closes the gaps they leave. Returns whether any
 * had one.
 */
export async function releaseTopicVideoHomeOrders(
	podcastEpisodeIds: string[] | SQLWrapper,
	handle: DbHandle = db,
): Promise<boolean> {
	// the featured films of those podcast episodes
	const homeOrderRows = await handle
		.select({ id: topicVideos.id })
		.from(topicVideos)
		.where(and(inArray(topicVideos.podcastEpisodeId, podcastEpisodeIds), isNotNull(topicVideos.homeOrder)))
	return releaseHomeOrders({ table: topicVideos, ids: homeOrderRows.map(({ id }) => id), handle })
}

/**
 * Clears the home order of every podcast episode of a topic and of their films, and closes the gaps they leave. Returns
 * whether any had one.
 */
export async function releaseTopicPodcastEpisodeHomeOrders(
	topicIds: string[],
	handle: DbHandle = db,
): Promise<boolean> {
	// release the topic's featured podcast episodes
	const isPodcastEpisodeOrderReleased = await releaseTopicHomeOrders({ table: podcastEpisodes, topicIds, handle })

	// then the films of every podcast episode of the topic
	const podcastEpisodeIds = handle
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(inArray(podcastEpisodes.topicId, topicIds))
	const isTopicVideoOrderReleased = await releaseTopicVideoHomeOrders(podcastEpisodeIds, handle)
	return isPodcastEpisodeOrderReleased || isTopicVideoOrderReleased
}
