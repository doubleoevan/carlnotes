// the Activity page's followed topics: the user's subscriptions with the topic invites waiting for their answer, one
// page at a time in the order the table sorts by, and the counts over all of them

import { ACTIVITY_TABLE_PAGE_SIZE, type SubscriptionCounts } from "@carlnotes/contracts/activity"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { db } from "@carlnotes/db"
import { loadUserEmail, toPendingTopicInviteFilter } from "@carlnotes/db/inviteFilters"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, count, desc, eq, ne, type SQL, sql } from "drizzle-orm"
import { alias, unionAll } from "drizzle-orm/pg-core"
import type { SubscriptionRowFields } from "./activity"
import { toTeamIdentity, withAvatarVersion } from "./avatars"
import { toMillisecondSortColumn, toNameSortColumn, toPageWindow, toSortOrder } from "./tableSorts"
import { OWNER_AND_TEAM_COLUMNS, toActiveMembershipJoinCondition } from "./topic/ownerAndTeamColumns"

// keep the sender separate from the owner when an admin invites someone
export const topicInviters = alias(users, "topic_inviters")

/**
 * Loads one page of the topics a user follows and the topic invites waiting for their answer, in the order the table
 * asks for or newest first.
 */
export async function loadSubscriptionRowsPage(
	userId: string,
	table: TableQuery = {},
): Promise<SubscriptionRowFields[]> {
	const subscribedAndInvitedTopics = await toSubscribedAndInvitedTopicsQuery(userId)
	const { pageSize, offset } = toPageWindow({ ...table, pageSize: table.pageSize ?? ACTIVITY_TABLE_PAGE_SIZE })
	const subscriptionRows = await db
		.select({
			topicId: topics.id,
			name: topics.name,
			...OWNER_AND_TEAM_COLUMNS,
			visibility: topics.visibility,
			imageHash: topics.imageHash,
			// the subscription's own columns, or the pending invite's
			subscribedAt: subscribedAndInvitedTopics.subscribedAt,
			isActive: subscribedAndInvitedTopics.isActive,
			isEmailEnabled: subscribedAndInvitedTopics.isEmailEnabled,
			inviteId: subscribedAndInvitedTopics.inviteId,
			inviterUsername: topicInviters.username,
		})
		.from(subscribedAndInvitedTopics)
		.innerJoin(topics, eq(topics.id, subscribedAndInvitedTopics.topicId))
		.innerJoin(users, eq(topics.ownerId, users.id))
		.leftJoin(topicInviters, eq(topicInviters.id, subscribedAndInvitedTopics.invitedByUserId))
		.leftJoin(teams, eq(teams.id, topics.teamId))
		// whether this user belongs to the owning team, which decides if a private one may be named
		.leftJoin(teamMembers, toActiveMembershipJoinCondition(userId))
		.orderBy(...toSubscriptionOrder(table, subscribedAndInvitedTopics), topics.id)
		.limit(pageSize)
		.offset(offset)

	// convert the joined owner and team columns to their identities
	return subscriptionRows.map((subscriptionRow) => ({
		...subscriptionRow,
		owner: withAvatarVersion(subscriptionRow.owner),
		team: toTeamIdentity(subscriptionRow.team),
	}))
}

/**
 * Counts every topic a user follows and every topic invite waiting for their answer, and how many are active and
 * emailed.
 */
export async function loadSubscriptionCounts(userId: string): Promise<SubscriptionCounts> {
	const subscribedAndInvitedTopics = await toSubscribedAndInvitedTopicsQuery(userId)
	const [countsRow] = await db
		.select({
			rowCount: count(),
			activeCount: sql<number>`count(*) filter (where ${subscribedAndInvitedTopics.isActive})`.mapWith(Number),
			emailOnCount: sql<number>`count(*) filter (where ${subscribedAndInvitedTopics.isEmailEnabled})`.mapWith(Number),
		})
		.from(subscribedAndInvitedTopics)
	return countsRow ?? { rowCount: 0, activeCount: 0, emailOnCount: 0 }
}

// the user's subscriptions on topics they do not own, active and inactive alike, with the newest pending invite to each
// topic they do not follow yet
async function toSubscribedAndInvitedTopicsQuery(userId: string) {
	// a user with no address has no pending invites
	const userEmail = await loadUserEmail(userId)
	const subscribedTopics = db
		.select({
			topicId: subscriptions.topicId,
			inviteId: sql<string | null>`null::text`.as("invite_id"),
			invitedByUserId: sql<string | null>`null::text`.as("invited_by_user_id"),
			subscribedAt: subscriptions.createdAt,
			isActive: subscriptions.isActive,
			isEmailEnabled: subscriptions.isEmailEnabled,
		})
		.from(subscriptions)
		.innerJoin(topics, eq(subscriptions.topicId, topics.id))
		.where(and(ne(topics.ownerId, userId), eq(subscriptions.subscriberUserId, userId)))
	const invitedTopics = newestTopicInvites(
		userEmail ? toPendingTopicInviteFilter({ userId, ...userEmail }) : sql`false`,
	)
	return unionAll(subscribedTopics, db.select().from(invitedTopics)).as("subscribed_and_invited_topics")
}

/**
 * Selects the same invitation for each Topic in Activity, badges and MCP.
 */
export function newestTopicInvites(inviteFilter: SQL | undefined) {
	return db
		.selectDistinctOn([invites.topicId], {
			topicId: sql<string>`${invites.topicId}`.as("topic_id"),
			inviteId: sql<string>`${invites.id}`.as("invite_id"),
			invitedByUserId: invites.invitedByUserId,
			subscribedAt: invites.invitedAt,
			isActive: sql<boolean>`false`.as("is_active"),
			isEmailEnabled: sql<boolean>`false`.as("is_email_enabled"),
		})
		.from(invites)
		.where(inviteFilter)
		.orderBy(invites.topicId, desc(invites.invitedAt), desc(invites.id))
		.as("invited_topics")
}

// the order a column's sort asks for, then the newest subscription first
function toSubscriptionOrder(
	table: TableQuery,
	subscribedAndInvitedTopics: Awaited<ReturnType<typeof toSubscribedAndInvitedTopicsQuery>>,
): SQL[] {
	// the name the Owner column shows: the team's if the user may see it named, or else the owner's
	const ownerName = sql`case when ${teams.isPublic} or ${teamMembers.userId} is not null then ${teams.name} else ${users.username} end`
	const sortOrder = toSortOrder(table, {
		name: toNameSortColumn(sql`${topics.name}`),
		owner: toNameSortColumn(ownerName),
		subscribed: toMillisecondSortColumn(subscribedAndInvitedTopics.subscribedAt),
		active: sql`${subscribedAndInvitedTopics.isActive}`,
		emails: sql`${subscribedAndInvitedTopics.isEmailEnabled}`,
	})
	return [...sortOrder, desc(subscribedAndInvitedTopics.subscribedAt)]
}
