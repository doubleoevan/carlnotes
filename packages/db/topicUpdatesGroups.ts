// Topic updates group the Topics a reader can open by ownership, Team membership, then subscription.

import { and, eq, ne, type SQL } from "drizzle-orm"
import { db } from "./index"
import { toMemberTeamIdsQuery, toTeamTopicFilter } from "./memberTeamTopics"
import { type ProfileReadAccess, toAdminReadFilter, toOwnTopicFilter } from "./profileReadAccess"
import { subscriptions, topics } from "./schema/topics"

// The cursor stores the count for each group in this order.
export const topicUpdatesGroups = ["own", "team", "subscribed"] as const

export type TopicUpdatesGroup = (typeof topicUpdatesGroups)[number]

// each group's Topic ids. a Topic is in the first group it fits
export type TopicIdsByUpdatesGroup = Record<TopicUpdatesGroup, string[]>

// The profile and the access used to read its Topic updates.
type LoadTopicIdsByUpdatesGroupOptions = { profileUserId: string; profileReadAccess: ProfileReadAccess }

// whose Teams, whether the reader sees only public Topics of public Teams that show the membership, and the filter
// of an admin's read
type LoadTeamTopicRowsOptions = { profileUserId: string; isPublicOnly: boolean; adminReadFilter: SQL | undefined }

/**
 * Loads the Topic ids for each group on Home and profiles. The owner can read every group.
 * An admin's read leaves out inspections that aren't public and Topics with unconverted Personal sources text.
 * The public view has the person's public Topics and those of public Teams that show the membership.
 * It omits the subscriptions.
 */
export async function loadTopicIdsByUpdatesGroup({
	profileUserId,
	profileReadAccess,
}: LoadTopicIdsByUpdatesGroupOptions): Promise<TopicIdsByUpdatesGroup> {
	// Public profile reads omit subscriptions and filter both remaining groups to public Topics.
	const isPublicOnly = profileReadAccess === "public"
	const adminReadFilter = toAdminReadFilter(profileReadAccess)
	const [ownTopicRows, teamTopicRows, subscribedTopicRows] = await Promise.all([
		db
			.select({ id: topics.id })
			.from(topics)
			.where(and(toOwnTopicFilter(profileUserId, profileReadAccess), adminReadFilter)),
		loadTeamTopicRows({ profileUserId, isPublicOnly, adminReadFilter }),
		isPublicOnly ? [] : loadSubscribedTopicRows(profileUserId, adminReadFilter),
	])
	return toTopicIdsByUpdatesGroup(
		ownTopicRows.map((topicRow) => topicRow.id),
		teamTopicRows.map((topicRow) => topicRow.id),
		subscribedTopicRows.map((topicRow) => topicRow.id),
	)
}

/**
 * Returns the three groups' Topic ids with each Topic kept in the first group that holds it.
 */
export function toTopicIdsByUpdatesGroup(
	ownTopicIds: string[],
	teamTopicIds: string[],
	subscribedTopicIds: string[],
): TopicIdsByUpdatesGroup {
	const ownTopicIdSet = new Set(ownTopicIds)
	const teamOnlyTopicIds = [...new Set(teamTopicIds)].filter((topicId) => !ownTopicIdSet.has(topicId))
	const earlierTopicIdSet = new Set([...ownTopicIds, ...teamOnlyTopicIds])
	return {
		own: ownTopicIds,
		team: teamOnlyTopicIds,
		subscribed: subscribedTopicIds.filter((topicId) => !earlierTopicIdSet.has(topicId)),
	}
}

// the Topics the person's active Teams own or hold through a share, narrowed if asked to public Topics of public
// Teams that show the membership
function loadTeamTopicRows({
	profileUserId,
	isPublicOnly,
	adminReadFilter,
}: LoadTeamTopicRowsOptions): Promise<{ id: string }[]> {
	const memberTeamIds = toMemberTeamIdsQuery({ profileUserId, isLeaderOnly: false, isPublicOnly })
	return db
		.select({ id: topics.id })
		.from(topics)
		.where(and(toTeamTopicFilter({ teamIds: memberTeamIds, isPublicOnly }), adminReadFilter))
}

// the Topics the person actively subscribes to that have not turned private
function loadSubscribedTopicRows(profileUserId: string, adminReadFilter: SQL | undefined): Promise<{ id: string }[]> {
	return db
		.select({ id: topics.id })
		.from(subscriptions)
		.innerJoin(topics, eq(topics.id, subscriptions.topicId))
		.where(
			and(
				eq(subscriptions.subscriberUserId, profileUserId),
				eq(subscriptions.isActive, true),
				ne(topics.visibility, "private"),
				adminReadFilter,
			),
		)
}
