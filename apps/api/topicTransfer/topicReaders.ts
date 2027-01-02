// who can open a Topic after its takeover: its Teams, its followers and its invites

import type { DbTransaction } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import type { TransferredTopic } from "@carlnotes/pipeline/inspections/transferInspections"
import { and, eq, gt, inArray, or, sql } from "drizzle-orm"
import { detachTopicFromTeam } from "../team/teams"
import { activateSubscription } from "../topic/subscriptions"

// a Topic right after its change of owner, and its next owner
type TopicReaderOptions = { transferredTopic: TransferredTopic; nextOwnerId: string }

// a Topic after its takeover, with the Teams that no longer show the Topic and the people who lost their access
export type MovedTopic = TransferredTopic & { formerTeamIds: string[]; formerReaderIds: string[] }

/**
 * Changes who can open a Topic after its takeover, and returns the Topic with the Teams and the people that lost it.
 * An open Topic keeps its followers and adds its former owner, and a closed Topic keeps only its next owner.
 */
export async function changeTopicReaders(
	transaction: DbTransaction,
	{ transferredTopic, nextOwnerId }: TopicReaderOptions,
): Promise<MovedTopic> {
	const {
		isKeptOpen,
		previousTopic: { id: topicId, ownerId: formerOwnerId },
	} = transferredTopic

	// leave the Teams first, because that ends the subscriptions that came through a Team
	const formerTeamIds = await loadTeamIdsToLeave(transaction, transferredTopic)
	const formerReaderIds: string[] = []
	for (const teamId of formerTeamIds) {
		formerReaderIds.push(...(await detachTopicFromTeam(transaction, { topicId, teamId, ownerId: formerOwnerId })))
	}

	// end the invites, keep the former owner on an open Topic, and end every subscription of a closed Topic
	await endTopicInvites(transaction, { transferredTopic, nextOwnerId })
	if (isKeptOpen) {
		await subscribeFormerOwner(transaction, { topicId, formerOwnerId })
	} else {
		formerReaderIds.push(...(await endTopicSubscriptions(transaction, topicId)))
	}

	// make the next owner a follower. this last write also counts the followers again
	await activateSubscription({ userId: nextOwnerId, topicId, transaction })
	return {
		...transferredTopic,
		formerTeamIds,
		formerReaderIds: [...new Set(formerReaderIds)].filter((userId) => userId !== nextOwnerId),
	}
}

// make the former owner a follower with an accepted invite, because an owner removes a follower through that invite
async function subscribeFormerOwner(
	transaction: DbTransaction,
	{ topicId, formerOwnerId }: { topicId: string; formerOwnerId: string },
): Promise<void> {
	await activateSubscription({ userId: formerOwnerId, topicId, transaction })
	await transaction
		.insert(invites)
		.values({ topicId, invitedUserId: formerOwnerId, maxUses: 1, usedCount: 1 })
		.onConflictDoNothing()
}

// end every subscription of a closed Topic.
// return its followers and the people whose private podcast address goes after the commit
async function endTopicSubscriptions(transaction: DbTransaction, topicId: string): Promise<string[]> {
	// end the subscriptions of the followers
	const subscriptionRows = await transaction
		.delete(subscriptions)
		.where(eq(subscriptions.topicId, topicId))
		.returning({ userId: subscriptions.subscriberUserId })

	// load the people with a private podcast address
	const podcastListenerRows = await transaction
		.select({ userId: podcastFeedTokens.userId })
		.from(podcastFeedTokens)
		.where(eq(podcastFeedTokens.topicId, topicId))
	return [...subscriptionRows, ...podcastListenerRows].map((readerRow) => readerRow.userId)
}

// the Teams that lose an open Topic: each Team of the former owner that only shows it, and its owning Team
// the owning Team comes last, because another Team that still has the Topic would take its place
// a closed Topic leaves every Team
async function loadTeamIdsToLeave(
	transaction: DbTransaction,
	{ isKeptOpen, previousTopic }: TransferredTopic,
): Promise<string[]> {
	// the former owner's own Teams
	const formerOwnerTeamIdQuery = transaction
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, previousTopic.ownerId), eq(teamMembers.isActive, true)))

	// the Teams that only show the Topic
	const sharedTeamRows = await transaction
		.select({ teamId: teamTopics.teamId })
		.from(teamTopics)
		.where(
			and(
				eq(teamTopics.topicId, previousTopic.id),
				isKeptOpen ? inArray(teamTopics.teamId, formerOwnerTeamIdQuery) : undefined,
			),
		)
	const sharedTeamIds = sharedTeamRows.map((sharedTeamRow) => sharedTeamRow.teamId)
	return previousTopic.teamId ? [...sharedTeamIds, previousTopic.teamId] : sharedTeamIds
}

// end the invites of a Topic.
// an open Topic keeps the accepted invites, so that its next owner can remove those followers
async function endTopicInvites(
	transaction: DbTransaction,
	{ transferredTopic: { isKeptOpen, previousTopic }, nextOwnerId }: TopicReaderOptions,
): Promise<void> {
	// delete the invites that nobody accepted, also the declined invites, because their addresses still open the Topic.
	// the next owner needs no invite either
	const nextOwnerEmailQuery = transaction.select({ email: users.email }).from(users).where(eq(users.id, nextOwnerId))
	const isUnneededInvite = or(
		eq(invites.usedCount, 0),
		eq(invites.invitedUserId, nextOwnerId),
		inArray(invites.email, nextOwnerEmailQuery),
	)
	const isInviteOfTopic = eq(invites.topicId, previousTopic.id)
	await transaction.delete(invites).where(and(isInviteOfTopic, isKeptOpen ? isUnneededInvite : undefined))

	// let nobody else in through a link that some people used
	await transaction
		.update(invites)
		.set({ maxUses: sql`${invites.usedCount}` })
		.where(and(isInviteOfTopic, gt(invites.maxUses, invites.usedCount)))
}
