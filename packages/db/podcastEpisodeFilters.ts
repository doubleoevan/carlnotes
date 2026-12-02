import { and, eq, exists, gt, or, type SQL } from "drizzle-orm"
import { toTopicRoleFilter } from "./contentFilters"
import { db, isPublicAndShown } from "./index"
import { podcastEpisodes } from "./schema/podcast"
import { subscriptions, topics } from "./schema/topics"

/**
 * Returns the podcast episode view rules in SQL, over the episode joined with its topic. A visitor sees a public shown
 * topic's episodes, checked by the public shown rule passed in, and a user also sees the episodes
 * toPodcastEpisodeAccessFilter allows.
 */
export function toPodcastEpisodeViewFilter(
	userId: string | null,
	publicAndShownFilter: SQL | undefined = isPublicAndShown,
): SQL | undefined {
	return userId ? or(toPodcastEpisodeAccessFilter(userId), publicAndShownFilter) : publicAndShownFilter
}

/**
 * Returns the podcast episodes a user may listen to through their account in SQL, over the episode joined with its
 * topic: a topic's episodes if they have a role on it, and an invite topic's episodes published after their
 * subscription to it activated.
 */
export function toPodcastEpisodeAccessFilter(userId: string): SQL | undefined {
	// an active subscription of the user's to the episode's topic that activated before the episode published
	const subscriptionBeforePublishQuery = db
		.select({ id: subscriptions.id })
		.from(subscriptions)
		.where(
			and(
				eq(subscriptions.topicId, topics.id),
				eq(subscriptions.subscriberUserId, userId),
				eq(subscriptions.isActive, true),
				gt(podcastEpisodes.publishedAt, subscriptions.createdAt),
			),
		)

	// a topic the user has a role on, or an invite topic subscribed to before the episode published
	return or(toTopicRoleFilter(userId), and(eq(topics.visibility, "invite"), exists(subscriptionBeforePublishQuery)))
}
