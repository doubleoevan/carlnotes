// whether two users have interacted, derived at invite creation

import { db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, exists, gt, inArray, or } from "drizzle-orm"

/**
 * Whether the sender counts as connected to the recipient.
 */
export async function isConnected(senderUserId: string, recipientUserId: string): Promise<boolean> {
	return (await loadConnectedUserIds(senderUserId, [recipientUserId])).has(recipientUserId)
}

/**
 * Loads which of the recipients the sender counts as connected to, in one query. Any one of the three checks is enough.
 */
export async function loadConnectedUserIds(senderUserId: string, recipientUserIds: string[]): Promise<Set<string>> {
	if (recipientUserIds.length === 0) {
		return new Set()
	}

	// a shared team: an active membership of the recipient in one of the sender's active teams
	const senderTeams = db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, senderUserId), eq(teamMembers.isActive, true)))
	const sharedTeam = db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(
			and(eq(teamMembers.userId, users.id), eq(teamMembers.isActive, true), inArray(teamMembers.teamId, senderTeams)),
		)

	// an active subscription that the recipient holds on one of the sender's topics
	const activeSubscription = db
		.select({ topicId: subscriptions.topicId })
		.from(subscriptions)
		.innerJoin(topics, eq(topics.id, subscriptions.topicId))
		.where(
			and(
				eq(subscriptions.subscriberUserId, users.id),
				eq(subscriptions.isActive, true),
				eq(topics.ownerId, senderUserId),
			),
		)

	// an invitation from the sender that the recipient accepted before, reaching them by account or by email address
	const acceptedInvite = db
		.select({ id: invites.id })
		.from(invites)
		.where(
			and(
				eq(invites.invitedByUserId, senderUserId),
				gt(invites.usedCount, 0),
				or(eq(invites.invitedUserId, users.id), eq(invites.email, users.email)),
			),
		)

	// the recipients that pass any of the checks
	const connectedUserRows = await db
		.select({ id: users.id })
		.from(users)
		.where(
			and(
				inArray(users.id, recipientUserIds),
				or(exists(sharedTeam), exists(activeSubscription), exists(acceptedInvite)),
			),
		)
	return new Set(connectedUserRows.map((connectedUserRow) => connectedUserRow.id))
}
