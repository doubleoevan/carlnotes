// Topic updates group the Topics a reader can open by ownership, Team membership, then subscription.

import { and, eq, exists, ne, notInArray, type SQLWrapper, sql } from "drizzle-orm"
import { db } from "./index"
import { toMemberTeamIdsQuery, toTeamTopicFilter } from "./memberTeamTopics"
import { type ProfileReadAccess, toAdminReadFilter, toOwnTopicFilter } from "./profileReadAccess"
import { subscriptions, topics } from "./schema/topics"

// The cursor stores the count for each group in this order.
export const topicUpdatesGroups = ["own", "team", "subscribed"] as const

export type TopicUpdatesGroup = (typeof topicUpdatesGroups)[number]

// Use null for groups the reader cannot open. Never fetch a list of IDs before the event page.
export type TopicIdsByUpdatesGroup = Record<TopicUpdatesGroup, SQLWrapper | null>

/** Keep each visible Topic in the first matching group, including on later pages. */
export function toTopicIdsByUpdatesGroup({
	profileUserId,
	profileReadAccess,
}: {
	profileUserId: string
	profileReadAccess: ProfileReadAccess
}): TopicIdsByUpdatesGroup {
	// Apply the profile audience to both ownership and Team membership.
	const isPublicOnly = profileReadAccess === "public"
	const adminReadFilter = toAdminReadFilter(profileReadAccess)
	const own = db
		.select({ id: topics.id })
		.from(topics)
		.where(and(toOwnTopicFilter(profileUserId, profileReadAccess), adminReadFilter))
	// Leave owned Topics in their first group when a Team also holds them.
	const teamIds = toMemberTeamIdsQuery({ profileUserId, isLeaderOnly: false, isPublicOnly })
	const team = db
		.select({ id: topics.id })
		.from(topics)
		.where(and(toTeamTopicFilter({ teamIds, isPublicOnly }), adminReadFilter, notInArray(topics.id, own)))
	if (isPublicOnly) {
		return { own, team, subscribed: null }
	}

	// Exclude private Topics and any Topic already covered by an earlier group.
	const activeSubscription = db
		.select({ one: sql`1` })
		.from(subscriptions)
		.where(
			and(
				eq(subscriptions.topicId, topics.id),
				eq(subscriptions.subscriberUserId, profileUserId),
				eq(subscriptions.isActive, true),
			),
		)
	// Match current subscriptions only after ownership and membership checks.
	const subscribed = db
		.select({ id: topics.id })
		.from(topics)
		.where(
			and(
				ne(topics.visibility, "private"),
				adminReadFilter,
				exists(activeSubscription),
				// Exclude both earlier groups.
				notInArray(topics.id, own),
				notInArray(topics.id, team),
			),
		)
	return { own, team, subscribed }
}
