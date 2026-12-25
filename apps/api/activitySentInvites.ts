// the Activity page's sent topic invites: one page at a time in the order the table sorts by, and the counts over all
// of them

import { ACTIVITY_TABLE_PAGE_SIZE, type SentInviteCounts } from "@carlnotes/contracts/activity"
import type { InviteRow } from "@carlnotes/contracts/invites"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, count, desc, eq, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm"
import { toProfileIdentity } from "./avatars"
import { toMillisecondSortColumn, toNameSortColumn, toPageWindow, toSortOrder } from "./tableSorts"

/**
 * Loads one page of the invites sent on the topics a user owns, in the order the table asks for or newest first, and
 * whether each invitee follows.
 */
export async function loadSentInviteRowsPage(userId: string, table: TableQuery = {}): Promise<InviteRow[]> {
	const { pageSize, offset } = toPageWindow({ ...table, pageSize: table.pageSize ?? ACTIVITY_TABLE_PAGE_SIZE })
	const sentInviteRows = await db
		.select({
			inviteId: invites.id,
			topicId: invites.topicId,
			name: topics.name,
			// the email address if the sender typed one, null on a username invitation
			inviteeEmail: invites.email,
			invitedAt: invites.invitedAt,
			subscribedAt: subscriptions.createdAt,
			// the invitee's account, null until the invitation names or resolves to one
			invitee: {
				userId: users.id,
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
			},
		})
		.from(invites)
		.innerJoin(topics, eq(invites.topicId, topics.id))
		// the invitee's account and their subscription, if they have either
		.leftJoin(users, INVITEE_JOIN_CONDITION)
		.leftJoin(subscriptions, INVITEE_SUBSCRIPTION_JOIN_CONDITION)
		.where(toSentInviteFilter(userId))
		.orderBy(...toSentInviteOrder(table), desc(invites.invitedAt), invites.id)
		.limit(pageSize)
		.offset(offset)

	// shape the rows as the payload sends them
	return sentInviteRows.map((inviteRow) => ({
		inviteId: inviteRow.inviteId,
		topicId: inviteRow.topicId ?? "",
		name: inviteRow.name,
		inviteeEmail: inviteRow.inviteeEmail,
		invitee: toProfileIdentity(inviteRow.invitee),
		invitedAt: inviteRow.invitedAt.toISOString(),
		subscribedAt: inviteRow.subscribedAt?.toISOString() ?? null,
	}))
}

/**
 * Counts every invite sent on the topics a user owns, and how many of the invitees follow.
 */
export async function loadSentInviteCounts(userId: string): Promise<SentInviteCounts> {
	// count the invites and the followers among their invitees
	const [countsRow] = await db
		.select({ rowCount: count(), acceptedCount: count(subscriptions.createdAt) })
		.from(invites)
		.innerJoin(topics, eq(invites.topicId, topics.id))
		// a follower is an invitee whose account has a subscription
		.leftJoin(users, INVITEE_JOIN_CONDITION)
		.leftJoin(subscriptions, INVITEE_SUBSCRIPTION_JOIN_CONDITION)
		.where(toSentInviteFilter(userId))
	return countsRow ?? { rowCount: 0, acceptedCount: 0 }
}

// the account an invite names, or the one its address belongs to
const INVITEE_JOIN_CONDITION = or(
	eq(users.id, invites.invitedUserId),
	and(isNull(invites.invitedUserId), eq(users.email, invites.email)),
)

// the invitee's active subscription to the invite's topic
const INVITEE_SUBSCRIPTION_JOIN_CONDITION = and(
	eq(subscriptions.topicId, invites.topicId),
	eq(subscriptions.subscriberUserId, users.id),
	eq(subscriptions.isActive, true),
)

// keep the user invites on the user's topics. leave out invite links and declined invites
function toSentInviteFilter(userId: string): SQL | undefined {
	return and(
		eq(topics.ownerId, userId),
		or(isNotNull(invites.email), isNotNull(invites.invitedUserId)),
		isNull(invites.declinedAt),
	)
}

// the order a column's sort asks for, or none for a column the table does not sort by
function toSentInviteOrder(table: TableQuery): SQL[] {
	return toSortOrder(table, {
		target: toNameSortColumn(sql`${topics.name}`),
		invitee: toNameSortColumn(sql`coalesce(${users.username}, ${invites.email})`),
		invited: toMillisecondSortColumn(invites.invitedAt),
		accepted: sql`coalesce(${toMillisecondSortColumn(subscriptions.createdAt)}, '-infinity'::timestamptz)`,
	})
}
