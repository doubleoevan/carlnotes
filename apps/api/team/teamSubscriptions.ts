import type { DbTransaction } from "@carlnotes/db"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, eq, gt, inArray, not, notInArray, type SQL } from "drizzle-orm"
import { deletePodcastFeedTokens } from "../podcast/podcastFeedTokens"
import { updateTopicSubscriberCounts } from "../topic/subscriberCounts"

const TEAM_TOPIC_BATCH_SIZE = 500
type TeamTopic = Pick<typeof topics.$inferSelect, "id" | "frequency">

// Visit the team's own Topics before its shares, restarting the cursor for the second list.
async function* loadTeamTopics(transaction: DbTransaction, teamIds: string[]): AsyncGenerator<TeamTopic[]> {
	// Read the same columns and ordering for each source.
	const columns = { id: topics.id, frequency: topics.frequency }
	const selectOwnedTopics = (after?: SQL) =>
		transaction
			.select(columns)
			.from(topics)
			.where(and(inArray(topics.teamId, teamIds), after))
	// Follow shares through the join table.
	const selectSharedTopics = (after?: SQL) =>
		transaction
			.selectDistinct(columns)
			.from(teamTopics)
			.innerJoin(topics, eq(topics.id, teamTopics.topicId))
			.where(and(inArray(teamTopics.teamId, teamIds), after))

	// Restart the cursor before visiting shares.
	for (const read of [selectOwnedTopics, selectSharedTopics]) {
		let afterId: string | undefined
		while (true) {
			const query = read(afterId === undefined ? undefined : gt(topics.id, afterId))
			const batch: TeamTopic[] = await query.orderBy(topics.id).limit(TEAM_TOPIC_BATCH_SIZE)

			// Yield each nonempty Topic batch.
			if (batch.length) {
				yield batch
			}
			// Stop on a partial page before advancing the cursor.
			if (batch.length < TEAM_TOPIC_BATCH_SIZE) {
				break
			}
			afterId = batch.at(-1)?.id
		}
	}
}

/** Retain only IDs needed to report new subscriptions once the join commits. */
export async function subscribeTeamMember(
	transaction: DbTransaction,
	teamId: string,
	userId: string,
): Promise<string[]> {
	const subscribedTopicIds: string[] = []
	for await (const batch of loadTeamTopics(transaction, [teamId])) {
		await saveTeamTopicSubscriptions(transaction, teamId, [userId], batch, (topicId) =>
			subscribedTopicIds.push(topicId),
		)
	}
	return subscribedTopicIds
}

/** Report each subscription activated by the Team. */
export function reportTeamSubscription(teamId: string, topicId: string, userId: string): void {
	trackEvent("topic_subscribed", userId, { entryPoint: "web", subscriptionSource: "team", topicId, teamId })
}

const MEMBER_BATCH_SIZE = 500

/** Generate each new subscription ID in the app, including for a large Team. */
export async function subscribeActiveMembers(
	transaction: DbTransaction,
	teamId: string,
	topic: TeamTopic,
): Promise<void> {
	// Wait for every page before reporting the attachment.
	const activated = await subscribeTeamToTopics(transaction, teamId, [topic])
	for (const { topicId, subscriberUserId } of activated) {
		reportTeamSubscription(teamId, topicId, subscriberUserId)
	}
}

/** Visit active members once and bound each write across all the Topics in a save. */
export async function subscribeTeamToTopics(transaction: DbTransaction, teamId: string, added: TeamTopic[]) {
	const activated: { topicId: string; subscriberUserId: string }[] = []
	if (!added.length) {
		return activated
	}
	const membersPerWrite = Math.max(1, Math.floor(MEMBER_BATCH_SIZE / added.length))
	let afterUserId: string | undefined
	while (true) {
		// Read the next active member IDs in primary key order.
		const after = afterUserId === undefined ? undefined : gt(teamMembers.userId, afterUserId)
		const members: { userId: string }[] = await transaction
			.select({ userId: teamMembers.userId })
			.from(teamMembers)
			.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true), after))
			.orderBy(teamMembers.userId)
			.limit(MEMBER_BATCH_SIZE)
		// Avoid an empty insert when the preceding page was full.
		if (!members.length) {
			break
		}

		// Preserve email and frequency for every existing subscription.
		const userIds = members.map((row) => row.userId)
		for (let offset = 0; offset < userIds.length; offset += membersPerWrite) {
			const saved = await activateSubscriptions(transaction, userIds.slice(offset, offset + membersPerWrite), added)
			activated.push(...saved)
		}
		// Continue at the last member, including already active subscribers.
		if (members.length < MEMBER_BATCH_SIZE) {
			break
		}
		afterUserId = members.at(-1)?.userId
	}

	// Recount all attached Topics once.
	await updateTopicSubscriberCounts(
		added.map((topic) => topic.id),
		transaction,
	)
	return activated
}

async function activateSubscriptions(transaction: DbTransaction, userIds: string[], teamTopics: TeamTopic[]) {
	// every user-topic pair goes into one multi-row upsert instead of a round-trip each
	const topicRows = teamTopics.flatMap((teamTopic) =>
		userIds.map((userId) => ({
			topicId: teamTopic.id,
			subscriberUserId: userId,
			isEmailEnabled: false,
			frequency: teamTopic.frequency,
		})),
	)
	// an already active subscription is left alone, so the rows returned are the ones the team made
	return transaction
		.insert(subscriptions)
		.values(topicRows)
		.onConflictDoUpdate({
			target: [subscriptions.topicId, subscriptions.subscriberUserId],
			set: { isActive: true },
			setWhere: not(subscriptions.isActive),
		})
		.returning({ topicId: subscriptions.topicId, subscriberUserId: subscriptions.subscriberUserId })
}

/**
 * Subscribes team members to the team topics with email off.
 */
export async function saveTeamTopicSubscriptions(
	transaction: DbTransaction,
	teamId: string,
	userIds: string[],
	teamTopics: TeamTopic[],
	onSubscribed = (topicId: string, userId: string) => reportTeamSubscription(teamId, topicId, userId),
): Promise<void> {
	// nothing to write with no members or no topics
	if (userIds.length === 0 || teamTopics.length === 0) {
		return
	}

	const savedSubscriptionRows = await activateSubscriptions(transaction, userIds, teamTopics)

	// update each topic's subscriber count
	await updateTopicSubscriberCounts(
		teamTopics.map((topic) => topic.id),
		transaction,
	)

	// report each subscription the team made, keyed to its subscriber
	for (const savedSubscriptionRow of savedSubscriptionRows) {
		onSubscribed(savedSubscriptionRow.topicId, savedSubscriptionRow.subscriberUserId)
	}
}

/**
 * Deactivates a team member's subscriptions on the team's topics.
 * A team member that the topic can still reach through another of their teams keeps their subscription to it.
 * A topic that another of their teams owns keeps their subscription to it.
 * A topic the team member owns themself keeps their subscription to it.
 */
export async function deactivateTeamTopicSubscriptions(
	transaction: DbTransaction,
	teamIds: string[],
	userIds: string[],
): Promise<void> {
	if (!userIds.length) {
		return
	}
	for await (const batch of loadTeamTopics(transaction, teamIds)) {
		await deactivateTopicBatch(
			transaction,
			teamIds,
			userIds,
			batch.map((row) => row.id),
		)
	}
}

async function deactivateTopicBatch(
	transaction: DbTransaction,
	teamIds: string[],
	userIds: string[],
	teamTopicIds: string[],
): Promise<void> {
	// a team member that the topic can still reach through another of their teams keeps their subscription to it
	// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
	const subscribedTopicIds = (userId: string) =>
		transaction
			.select({ topicId: teamTopics.topicId })
			.from(teamTopics)
			.innerJoin(teamMembers, and(eq(teamMembers.teamId, teamTopics.teamId), eq(teamMembers.isActive, true)))
			.where(and(eq(teamMembers.userId, userId), notInArray(teamTopics.teamId, teamIds)))
	// a topic another of their teams owns keeps their subscription to it
	// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
	const teamOwnedTopicIds = (userId: string) =>
		transaction
			.select({ topicId: topics.id })
			.from(topics)
			.innerJoin(teamMembers, and(eq(teamMembers.teamId, topics.teamId), eq(teamMembers.isActive, true)))
			.where(and(eq(teamMembers.userId, userId), notInArray(topics.teamId, teamIds)))
	// a topic the team member owns themself keeps their subscription to it
	// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
	const userOwnedTopicIds = (userId: string) =>
		transaction.select({ topicId: topics.id }).from(topics).where(eq(topics.ownerId, userId))

	// the rows deactivate instead of being deleted, and the user's podcast feed token for each of those topics is deleted
	for (const userId of userIds) {
		const deactivatedSubscriptionRows = await transaction
			.update(subscriptions)
			.set({ isActive: false, isEmailEnabled: false })
			.where(
				and(
					inArray(subscriptions.topicId, teamTopicIds),
					eq(subscriptions.subscriberUserId, userId),
					notInArray(subscriptions.topicId, subscribedTopicIds(userId)),
					notInArray(subscriptions.topicId, teamOwnedTopicIds(userId)),
					notInArray(subscriptions.topicId, userOwnedTopicIds(userId)),
				),
			)
			.returning({ topicId: subscriptions.topicId })
		await deletePodcastFeedTokens(
			deactivatedSubscriptionRows.map((row) => row.topicId),
			userId,
			transaction,
		)
	}
	await updateTopicSubscriberCounts(teamTopicIds, transaction)
}
