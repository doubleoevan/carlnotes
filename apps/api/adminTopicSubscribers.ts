// a topic's subscribers for the admin console's subtable: one page at a time in the order the table sorts by, newest
// follow first by default, with the totals across every page on the default order's first page

import type { AdminTopicSubscriberPage, AdminTopicSubscriberTotals } from "@carlnotes/contracts/admin"
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { db } from "@carlnotes/db"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, count, desc, eq, inArray, max, type SQL, sql } from "drizzle-orm"
import { isActiveNonOwnerTopicSubscription } from "./topic/subscriberCounts"

// the page size of the subscriber subtable, which is also the largest page a request may ask for
export const ADMIN_TOPIC_SUBSCRIBER_PAGE_SIZE = 100

// the page, its size, and the column the table sorts by, in which direction
type AdminTopicSubscriberPageOptions = { page: number; pageSize?: number; sortKey?: string; isDescending?: boolean }

/**
 * Returns a page of a topic's subscribers in the order asked for, with the totals on the default order's first page.
 * Null for a missing topic.
 */
export async function loadAdminTopicSubscribers(
	topicId: string,
	{ page, pageSize = ADMIN_TOPIC_SUBSCRIBER_PAGE_SIZE, sortKey, isDescending }: AdminTopicSubscriberPageOptions,
): Promise<AdminTopicSubscriberPage | null> {
	// return null for a missing topic
	const [topic] = await db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId))
	if (!topic) {
		return null
	}

	// the page's subscribers, and the totals with the default order's first page, which the table reads once
	const sortColumn = toSortColumn(topicId, sortKey)
	const [topicSubscriberRows, topicSubscriberTotals] = await Promise.all([
		db
			.select({
				userId: users.id,
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
				email: users.email,
				plan: users.plan,
				signedUpAt: users.createdAt,
				lastLoginAt: users.lastLoginAt,
				subscribedAt: subscriptions.createdAt,
				isEmailEnabled: subscriptions.isEmailEnabled,
			})
			.from(subscriptions)
			// the topics join supplies the owner id that isActiveNonOwnerTopicSubscription reads
			.innerJoin(topics, eq(topics.id, subscriptions.topicId))
			.innerJoin(users, eq(users.id, subscriptions.subscriberUserId))
			.where(and(eq(subscriptions.topicId, topicId), isActiveNonOwnerTopicSubscription))
			.orderBy(
				...(sortColumn ? [isDescending ? desc(sortColumn) : sortColumn] : []),
				desc(subscriptions.createdAt),
				subscriptions.subscriberUserId,
			)
			.limit(pageSize)
			.offset(page * pageSize),
		page === 0 && !sortColumn ? loadTopicSubscriberTotals(topicId) : null,
	])

	// each subscriber with their avatar's version in place of its storage key, the topic's emails to them, 0 for one it
	// never emailed, and their dates as iso strings
	const sentEmailsByUserId = await loadSentEmailsByUserId({
		topicId,
		userIds: topicSubscriberRows.map(({ userId }) => userId),
	})
	const topicSubscribers = topicSubscriberRows.map(
		({ avatarSource, avatarKey, signedUpAt, lastLoginAt, subscribedAt, ...topicSubscriberRow }) => {
			const sentEmails = sentEmailsByUserId.get(topicSubscriberRow.userId)
			return {
				...topicSubscriberRow,
				avatarVersion: toAvatarVersion({ avatarSource, avatarKey }),
				emailCount: sentEmails?.emailCount ?? 0,
				signedUpAt: signedUpAt.toISOString(),
				lastLoginAt: lastLoginAt?.toISOString() ?? null,
				subscribedAt: subscribedAt.toISOString(),
				lastEmailedAt: sentEmails?.lastEmailedAt?.toISOString() ?? null,
			}
		},
	)
	return { subscribers: topicSubscribers, totals: topicSubscriberTotals }
}

// the expression a sort key orders by, or undefined for the default order. empty dates sort before real ones in
// ascending order. only the emailed and last email sorts read the topic's emails, and they read them for every
// subscriber
function toSortColumn(topicId: string, sortKey: string | undefined): SQL | undefined {
	// the topic's emails to the subscriber on the row
	const sentEmailsFilter = sql`${topicEmailSends.topicId} = ${topicId} and ${topicEmailSends.recipientUserId} = ${users.id}`
	const sortColumns = new Map<string, SQL>([
		["subscriber", sql`lower(${users.username})`],
		["email", sql`lower(${users.email})`],
		["plan", sql`lower(${users.plan}::text)`],
		["signup", sql`${users.createdAt}`],
		["lastLogin", sql`coalesce(${users.lastLoginAt}, '-infinity')`],
		["subscribed", sql`${subscriptions.createdAt}`],
		["emails", sql`${subscriptions.isEmailEnabled}`],
		["emailed", sql`(select count(*) from ${topicEmailSends} where ${sentEmailsFilter})`],
		[
			"lastEmail",
			sql`coalesce((select max(${topicEmailSends.sentAt}) from ${topicEmailSends} where ${sentEmailsFilter}), '-infinity')`,
		],
	])
	return sortColumns.get(sortKey ?? "")
}

// how many emails the topic sent each of the page's subscribers, and when it sent the latest
async function loadSentEmailsByUserId({
	topicId,
	userIds,
}: {
	topicId: string
	userIds: string[]
}): Promise<Map<string, { emailCount: number; lastEmailedAt: Date | null }>> {
	// an empty page has nobody to count
	if (!userIds.length) {
		return new Map()
	}

	// the sends to the page's subscribers alone, grouped by recipient
	const sentEmailRows = await db
		.select({
			recipientUserId: topicEmailSends.recipientUserId,
			emailCount: count(),
			lastEmailedAt: max(topicEmailSends.sentAt),
		})
		.from(topicEmailSends)
		.where(and(eq(topicEmailSends.topicId, topicId), inArray(topicEmailSends.recipientUserId, userIds)))
		.groupBy(topicEmailSends.recipientUserId)
	return new Map(
		sentEmailRows.flatMap(({ recipientUserId, ...sentEmails }) =>
			recipientUserId ? [[recipientUserId, sentEmails] as const] : [],
		),
	)
}

// the totals across every subscriber: how many subscribe, how many receive the topic's emails, and the emails sent to
// them
async function loadTopicSubscriberTotals(topicId: string): Promise<AdminTopicSubscriberTotals> {
	// the emails the topic sent each recipient
	const sentEmailCounts = db
		.select({ recipientUserId: topicEmailSends.recipientUserId, emailCount: count().as("email_count") })
		.from(topicEmailSends)
		.where(eq(topicEmailSends.topicId, topicId))
		.groupBy(topicEmailSends.recipientUserId)
		.as("sent_email_counts")

	// one aggregate over the active non-owner subscriptions, without their accounts
	const [totalsRow] = await db
		.select({
			rowCount: count(),
			emailOnCount: sql<number>`count(*) filter (where ${subscriptions.isEmailEnabled})`.mapWith(Number),
			totalEmailCount: sql<number>`coalesce(sum(${sentEmailCounts.emailCount}), 0)`.mapWith(Number),
		})
		.from(subscriptions)
		.innerJoin(topics, eq(topics.id, subscriptions.topicId))
		.leftJoin(sentEmailCounts, eq(sentEmailCounts.recipientUserId, subscriptions.subscriberUserId))
		.where(and(eq(subscriptions.topicId, topicId), isActiveNonOwnerTopicSubscription))
	return {
		rowCount: totalsRow?.rowCount ?? 0,
		emailOnCount: totalsRow?.emailOnCount ?? 0,
		totalEmailCount: totalsRow?.totalEmailCount ?? 0,
	}
}
