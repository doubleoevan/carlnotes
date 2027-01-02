import { and, eq, type SQL, sql } from "drizzle-orm"
import { subscriptions, topics } from "./schema/topics"

// Pair each recipient with exactly one Topic or Finding to check.
export type NotificationTarget = { userId: string; targetId: string }

export const notificationRecipientId = sql<string>`requested.user_id`
export const notificationTargetId = sql<string>`requested.target_id`

// Bind the two columns in the same order so each permission check stays with its recipient.
export function toNotificationTargetRows(targets: NotificationTarget[]): SQL {
	const userIds = targets.map((target) => target.userId)
	const targetIds = targets.map((target) => target.targetId)
	return sql`unnest(${sql.param(userIds)}::text[], ${sql.param(targetIds)}::text[]) as requested(user_id, target_id)`
}

// Join at most one active subscription using the unique Topic and subscriber pair.
export const activeRecipientSubscription = and(
	eq(subscriptions.topicId, topics.id),
	eq(subscriptions.subscriberUserId, notificationRecipientId),
	eq(subscriptions.isActive, true),
)
