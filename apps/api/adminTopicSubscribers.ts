import type { AdminTopicSubscriberPage } from "@carlnotes/contracts/admin"
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { db } from "@carlnotes/db"
import { topicEmailSends } from "@carlnotes/db/schema/topicEmailSends"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, count, desc, eq, max, sql } from "drizzle-orm"
import { isActiveNonOwnerTopicSubscription } from "./topic/subscriberCounts"

/** Lists a topic's subscribers in the requested order with totals across pages. Null for a missing topic. */
export async function loadAdminTopicSubscribers(
	topicId: string,
	{
		page,
		pageSize,
		sortKey,
		isDescending,
	}: { page: number; pageSize?: number; sortKey?: string; isDescending?: boolean },
): Promise<AdminTopicSubscriberPage | null> {
	// return null for a missing topic
	const [topic] = await db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId))
	if (!topic) {
		return null
	}

	// how many emails the topic sent each recipient, and when it sent the latest
	const sentEmails = db
		.select({
			recipientUserId: topicEmailSends.recipientUserId,
			emailCount: count().as("email_count"),
			lastEmailedAt: max(topicEmailSends.sentAt).as("last_emailed_at"),
		})
		.from(topicEmailSends)
		.where(eq(topicEmailSends.topicId, topicId))
		.groupBy(topicEmailSends.recipientUserId)
		.as("sent_emails")

	// Only fixed expressions can become order keys. Empty dates sort before real ones in ascending order.
	const orderColumns = new Map([
		["subscriber", sql`lower(${users.username})`],
		["email", sql`lower(${users.email})`],
		["plan", sql`lower(${users.plan}::text)`],
		["signup", sql`${users.createdAt}`],
		["lastLogin", sql`coalesce(${users.lastLoginAt},'-infinity')`],
		["subscribed", sql`${subscriptions.createdAt}`],
		["emails", sql`${subscriptions.isEmailEnabled}`],
		["emailed", sql`coalesce(${sentEmails.emailCount},0)`],
		["lastEmail", sql`coalesce(${sentEmails.lastEmailedAt},'-infinity')`],
	])
	const sortColumn = orderColumns.get(sortKey ?? "")
	const order = sortColumn && isDescending ? desc(sortColumn) : sortColumn

	// the active non-owner subscriptions with each subscriber's account and the topic's emails to them.
	// the topics join supplies the owner id that isActiveNonOwnerTopicSubscription reads
	const subscriberQuery = db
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
			emailCount: sentEmails.emailCount,
			lastEmailedAt: sentEmails.lastEmailedAt,
			rowCount: sql<number>`count(*) over ()`.mapWith(Number),
			emailOnCount: sql<number>`count(*) filter (where ${subscriptions.isEmailEnabled}) over ()`.mapWith(Number),
			totalEmailCount: sql<number>`coalesce(sum(${sentEmails.emailCount}) over (),0)`.mapWith(Number),
		})
		.from(subscriptions)
		.innerJoin(topics, eq(topics.id, subscriptions.topicId))
		.innerJoin(users, eq(users.id, subscriptions.subscriberUserId))
		.leftJoin(sentEmails, eq(sentEmails.recipientUserId, users.id))
		.where(and(eq(subscriptions.topicId, topicId), isActiveNonOwnerTopicSubscription))
		.orderBy(...(order ? [order] : []), desc(subscriptions.createdAt), users.id)
	const topicSubscriberRows = await subscriberQuery.limit(pageSize ?? 2147483647).offset(page * (pageSize ?? 0))

	// each subscriber with their avatar's version in place of its storage key, 0 for one the topic never emailed, and
	// their dates as iso strings
	// A stale offset can leave no row to carry the window totals. Fetch just the first in that case.
	const totals = topicSubscriberRows[0] ?? (page > 0 ? (await subscriberQuery.limit(1).offset(0))[0] : undefined)
	return {
		rowCount: totals?.rowCount ?? 0,
		emailOnCount: totals?.emailOnCount ?? 0,
		totalEmailCount: totals?.totalEmailCount ?? 0,
		subscribers: topicSubscriberRows.map(
			({
				avatarSource,
				avatarKey,
				emailCount,
				signedUpAt,
				lastLoginAt,
				subscribedAt,
				lastEmailedAt,
				rowCount: _rowCount,
				emailOnCount: _emailOnCount,
				totalEmailCount: _totalEmailCount,
				...topicSubscriberRow
			}) => ({
				...topicSubscriberRow,
				avatarVersion: toAvatarVersion({ avatarSource, avatarKey }),
				emailCount: emailCount ?? 0,
				signedUpAt: signedUpAt.toISOString(),
				lastLoginAt: lastLoginAt?.toISOString() ?? null,
				subscribedAt: subscribedAt.toISOString(),
				lastEmailedAt: lastEmailedAt?.toISOString() ?? null,
			}),
		),
	}
}
