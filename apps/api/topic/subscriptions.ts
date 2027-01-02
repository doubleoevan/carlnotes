// the subscription writes for the topic routes

import { inviteDeletePayload, subscriptionEmailPayload, subscriptionPayload } from "@carlnotes/contracts/payloads"
import { type DbTransaction, db } from "@carlnotes/db"
import { hasUnconvertedPersonalSources } from "@carlnotes/db/personalSourcesAuthority"
import {
	lockPersonalSourcesTopic,
	lockTopics,
	lockTopicWithSameOwner,
	PersonalSourcesConversionError,
} from "@carlnotes/db/personalSourcesLocks"
import { invites } from "@carlnotes/db/schema/invites"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { type AnalyticsProperties, type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import { deletePodcastFeedToken } from "../podcast/podcastFeedTokens"
import { loadOwnedTopic, verifiedEmailQuery } from "./permissions"
import { updateTopicSubscriberCount } from "./subscriberCounts"

// the user, the topic, whether to subscribe or unsubscribe, the request's analytics properties, where the change came
// from (the topic page unless it names the mcp server), and whether a reactivation keeps the email preference off
type SetTopicSubscriptionOptions = {
	userId: string
	topicId: string
	isSubscribed: boolean
	analyticsProperties: AnalyticsProperties
	subscriptionSource?: "page" | "mcp"
	isEmailPreferenceKept?: boolean
}

/**
 * Subscribe or unsubscribe the current user. On an "invite" topic, subscribing is how the invitee accepts.
 * Unsubscribing only deactivates the row, so it can be reactivated. deleteTopicSubscription removes it for good.
 */
export async function setTopicSubscription({
	userId,
	topicId,
	isSubscribed,
	analyticsProperties,
	subscriptionSource = "page",
	isEmailPreferenceKept = false,
}: SetTopicSubscriptionOptions): Promise<boolean> {
	// only a visible topic can be subscribed to
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
	if (!topic || !(await isAllowed(userId, "topic:view", topic))) {
		return false
	}

	// the owner's subscription exists from creation, so the subscribe direction only ever restores it.
	const isTopicOwner = topic.ownerId === userId
	if (isTopicOwner && !isSubscribed) {
		return false
	}
	if (!isTopicOwner && topic.visibility === "private") {
		return false
	}

	// the event's properties: the request's, the topic, and where the subscription came from
	const subscriptionProperties = {
		...analyticsProperties,
		topicId,
		isTopicPublic: topic.visibility === "public",
		subscriptionSource,
	}

	// unsubscribing deactivates this user's direct row and turns its email preference off too
	if (!isSubscribed) {
		await db.transaction(async (transaction) => {
			// lock the topic before the first write, because a takeover locks it first too
			await lockTopics(transaction, [topicId])
			await transaction
				.update(subscriptions)
				.set({ isActive: false, isEmailEnabled: false })
				.where(and(eq(subscriptions.topicId, topicId), eq(subscriptions.subscriberUserId, userId)))
			// the count moves with the row, in the same transaction, so no read sees one without the other
			await updateTopicSubscriberCount(topicId, transaction)
		})

		// delete the user's podcast feed token for the topic, and clear the user's own news, which read the Topic
		await deletePodcastFeedToken({ topicId, userId })
		await clearOwnTopicUpdates(userId)
		trackEvent("topic_unsubscribed", userId, subscriptionProperties)
		return true
	}

	// reactivate the subscription or insert one, unless a takeover changed the Topic's owner after the check. then clear
	// the user's news, which reads the Topic
	await db.transaction(async (transaction) => {
		await lockTopicWithSameOwner(transaction, topic)
		await activateSubscription({ userId, topicId, isEmailRestored: !isEmailPreferenceKept, transaction })
	})
	await clearOwnTopicUpdates(userId)
	trackEvent("topic_subscribed", userId, subscriptionProperties)
	return true
}

/**
 * Permanently remove the user's subscription row.
 */
export async function deleteTopicSubscription(
	userId: string,
	topicId: string,
	analyticsProperties: AnalyticsProperties,
): Promise<void> {
	// the invite gets deleted with the subscription. a takeover locks the topic before its first write too
	await db.transaction(async (transaction) => {
		await lockTopics(transaction, [topicId])
		await transaction
			.delete(subscriptions)
			.where(and(eq(subscriptions.topicId, topicId), eq(subscriptions.subscriberUserId, userId)))
		// the invite matches by resolved account or by a verified address, and the count updates after deletion
		await transaction
			.delete(invites)
			.where(
				and(
					eq(invites.topicId, topicId),
					or(inArray(invites.email, verifiedEmailQuery(userId)), eq(invites.invitedUserId, userId)),
				),
			)
		await updateTopicSubscriberCount(topicId, transaction)
	})

	// delete the user's podcast feed token for the topic, clear the user's own news, and report the unsubscribe
	await deletePodcastFeedToken({ topicId, userId })
	await clearOwnTopicUpdates(userId)
	trackEvent("topic_unsubscribed", userId, { ...analyticsProperties, topicId, subscriptionSource: "page" })
}

/**
 * Permanently remove the owner's invite row, whether it names an email or a username.
 */
export async function deleteTopicInvite(ownerId: string, topicId: string, inviteId: string): Promise<boolean> {
	// only the topic's owner may delete one of its invitations
	if (!(await loadOwnedTopic(ownerId, topicId))) {
		return false
	}

	// the row scoped to this topic, read first so the invitee's subscription is deleted with it
	const [invite] = await db
		.select({ id: invites.id, email: invites.email, invitedUserId: invites.invitedUserId })
		.from(invites)
		.where(and(eq(invites.id, inviteId), eq(invites.topicId, topicId)))
	if (!invite) {
		return false
	}

	// the subscription gets deleted with the invite, while the topic is still the owner's
	await db.transaction(async (transaction) => {
		await lockTopicWithSameOwner(transaction, { id: topicId, ownerId })
		await transaction.delete(invites).where(eq(invites.id, invite.id))
		// the invitee is the resolved account, or whoever holds the invited address
		const inviteeId = invite.invitedUserId
			? db.select({ id: users.id }).from(users).where(eq(users.id, invite.invitedUserId))
			: db
					.select({ id: users.id })
					.from(users)
					.where(eq(users.email, invite.email ?? ""))
		// their subscription rows are deleted with it, and the count updates after
		await transaction
			.delete(subscriptions)
			.where(and(eq(subscriptions.topicId, topicId), inArray(subscriptions.subscriberUserId, inviteeId)))
		await updateTopicSubscriberCount(topicId, transaction)

		// delete each invitee's podcast feed token for the topic
		const inviteeRows = await inviteeId
		await Promise.all(inviteeRows.map((inviteeRow) => deletePodcastFeedToken({ topicId, userId: inviteeRow.id })))
	})
	return true
}

/**
 * Turn the user's email preference for a topic subscription on or off, independent of its active state.
 */
export async function setSubscriptionEmailEnabled(
	userId: string,
	topicId: string,
	isEmailEnabled: boolean,
): Promise<void> {
	// only this user's own row on this topic
	await db
		.update(subscriptions)
		.set({ isEmailEnabled })
		.where(and(eq(subscriptions.topicId, topicId), eq(subscriptions.subscriberUserId, userId)))
}

/**
 * Reactivate an existing subscription row or insert a new one. Accepting an invite token joins through here too.
 * Reactivating an inactive row turns its email back on, unless the caller keeps the email preference.
 */
export async function activateSubscription({
	userId,
	topicId,
	isEmailRestored = true,
	transaction,
}: {
	userId: string
	topicId: string
	isEmailRestored?: boolean
	transaction: DbTransaction
}): Promise<void> {
	// serialize access changes with the first private confirmation
	const topic = await lockPersonalSourcesTopic(transaction, topicId)
	if (!topic || (topic.ownerId !== userId && (await hasUnconvertedPersonalSources(topicId, transaction)))) {
		throw new PersonalSourcesConversionError()
	}

	// an unfollow turned the email off, so a follow after it turns the email back on. an active row keeps its preference
	const restoredEmail = isEmailRestored
		? { isEmailEnabled: sql`case when ${subscriptions.isActive} then ${subscriptions.isEmailEnabled} else true end` }
		: {}

	// restore the subscription and its delivery frequency in the same transaction as the count
	await transaction
		.insert(subscriptions)
		.values({ topicId, subscriberUserId: userId, frequency: topic.frequency })
		.onConflictDoUpdate({
			target: [subscriptions.topicId, subscriptions.subscriberUserId],
			set: { isActive: true, frequency: topic.frequency, ...restoredEmail },
		})
	await updateTopicSubscriberCount(topicId, transaction)
}

// the subscription routes: joining, leaving, deleting an invite, and the email preference
export const subscriptionsRoute = new Hono<AppEnv>()
	.post("/topics/:id/subscription", zValidator("json", subscriptionPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// subscribe, reactivate, or deactivate the current user's subscription to a public or invite topic
		const { isSubscribed, isEmailPreferenceKept } = context.req.valid("json")
		const isTopicSubscriptionSet = await setTopicSubscription({
			userId,
			topicId: context.req.param("id"),
			isSubscribed,
			isEmailPreferenceKept,
			analyticsProperties: toAnalyticsProperties(context),
		})
		return isTopicSubscriptionSet ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.delete("/topics/:id/subscription", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// permanently remove the user's own subscription row and their invite, distinct from deactivating it
		await deleteTopicSubscription(userId, context.req.param("id"), toAnalyticsProperties(context))
		return context.json({ ok: true })
	})
	.delete("/topics/:id/invite", zValidator("json", inviteDeletePayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// delete an invitation on the user's own topic, dropping that invitee's subscription with it. owner only
		const isDeleted = await deleteTopicInvite(userId, context.req.param("id"), context.req.valid("json").inviteId)
		return isDeleted ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.post("/topics/:id/subscription-email", zValidator("json", subscriptionEmailPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// an admin switches anybody's, so a support request never needs a database console
		const { isEmailEnabled, subscriberUserId } = context.req.valid("json")
		const isActingForAnother = subscriberUserId !== undefined && subscriberUserId !== userId
		if (isActingForAnother && !(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "forbidden" }, 403)
		}
		await setSubscriptionEmailEnabled(subscriberUserId ?? userId, context.req.param("id"), isEmailEnabled)

		// report the switch for the subscriber whose topic scan email it is
		trackEvent("email_digest_toggled", subscriberUserId ?? userId, {
			...toAnalyticsProperties(context),
			topicId: context.req.param("id"),
			isEnabled: isEmailEnabled,
		})
		return context.json({ ok: true })
	})
