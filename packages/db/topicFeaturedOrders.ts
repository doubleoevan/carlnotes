// a Topic's featured orders: its home order with the home orders of its podcast episodes, their films, and its Topic
// Posts, and the featured profile items that name it. a Topic that leaves the public set or is deleted releases them all
import { releaseHomeOrder, releaseTopicHomeOrders } from "./homeOrder"
import { type DbHandle, db } from "./index"
import { releaseTopicPodcastEpisodeHomeOrders } from "./podcastEpisodeHomeOrder"
import { releaseTopicProfileOrders } from "./profileOrder"
import { topicPosts } from "./schema/topicPosts"
import { topics } from "./schema/topics"

// what a release cleared: whether the home lost a row, and the users whose featured profile items changed
export type ReleasedTopicFeaturedOrders = { isHomeOrderReleased: boolean; releasedProfileUserIds: string[] }

/**
 * Clears a Topic's home order and closes the gap it leaves, with the home orders of its podcast episodes, of their
 * films, and of its Topic Posts, then releases the featured profile items that name it. Returns whether the home lost
 * a row and whose featured profile items changed.
 */
export async function releaseTopicFeaturedOrders(
	topicId: string,
	handle: DbHandle = db,
): Promise<ReleasedTopicFeaturedOrders> {
	// the topic's home podcasts, home films, and home Topic Posts leave the home with it
	const isPodcastEpisodeOrderReleased = await releaseTopicPodcastEpisodeHomeOrders([topicId], handle)
	const isTopicPostOrderReleased = await releaseTopicHomeOrders({ table: topicPosts, topicIds: [topicId], handle })
	const isTopicOrderReleased = await releaseHomeOrder({ table: topics, id: topicId, handle })

	// the featured profile items that name the topic or its items
	const releasedProfileUserIds = await releaseTopicProfileOrders(topicId, handle)
	return {
		isHomeOrderReleased: isPodcastEpisodeOrderReleased || isTopicPostOrderReleased || isTopicOrderReleased,
		releasedProfileUserIds,
	}
}
