import { type DbTransaction, db } from "@carlnotes/db"
import { toConvertedPersonalSourcesFilter } from "@carlnotes/db/personalSourcesAuthority"
import { lockTopics, TopicOwnerChangedError } from "@carlnotes/db/personalSourcesLocks"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm"
import { isLeaderRole } from "../authorization"
import { toTopicAccessFilter } from "../topic/permissions"
import { updateTopicSubscriberCounts } from "../topic/subscriberCounts"
import { toTeamRole } from "./members"
import { subscribeTeamToTopics } from "./teamSubscriptions"

export type TeamTopicEdit = { topicId: string; action: "add" | "remove" }
type HeldTopic = Pick<typeof topics.$inferSelect, "id" | "ownerId" | "teamId" | "frequency">
type EditableTopic = HeldTopic & { canAttach: boolean; isConverted: boolean }
type EditScope = { transaction: DbTransaction; teamId: string; userId: string; isLeader: boolean }

const ADD_REJECTION = "That topic isn't yours to add."
const REMOVE_REJECTION = "A topic couldn't be removed. Try saving again."
const SAVE_REJECTION = "That topic couldn't be saved. Try again."

// Check the same ownership, visibility and Personal sources rules as a single attachment.
async function readEditTopics(
	{ transaction, userId }: EditScope,
	submittedTopicIds: string[],
): Promise<Map<string, EditableTopic>> {
	const rows = await transaction
		.select({
			id: topics.id,
			ownerId: topics.ownerId,
			teamId: topics.teamId,
			frequency: topics.frequency,
			canAttach: sql<boolean>`(${topics.ownerId}=${userId} or ${topics.visibility}='public' or (${topics.visibility}='invite' and ${toTopicAccessFilter(userId)}))`,
			isConverted: sql<boolean>`(${toConvertedPersonalSourcesFilter()})`,
		})
		.from(topics)
		.where(inArray(topics.id, submittedTopicIds))
	return new Map(rows.map((row) => [row.id, row]))
}

function rejectEdit(scope: EditScope, edit: TeamTopicEdit, topic?: EditableTopic): string | null {
	if (edit.action === "remove") {
		return scope.isLeader || topic?.ownerId === scope.userId ? null : REMOVE_REJECTION
	}
	// Require leadership and access before widening a Topic’s audience.
	if (!scope.isLeader || !topic?.canAttach) {
		return ADD_REJECTION
	}
	return topic.isConverted ? null : SAVE_REJECTION
}

// Stop at the first rejected edit, including a lost permission while waiting for locks.
function acceptedEdits(scope: EditScope, edits: TeamTopicEdit[], byId: Map<string, EditableTopic>) {
	const added: HeldTopic[] = []
	const removed: HeldTopic[] = []
	let applied = 0
	// Record only the changes before a rejected edit.
	for (const edit of edits) {
		const topic = byId.get(edit.topicId)
		const rejection = rejectEdit(scope, edit, topic)
		if (rejection) {
			return { added, removed, applied, rejection }
		}

		// A retry after a committed removal can find no Topic left.
		if (topic) {
			const changes = edit.action === "add" ? added : removed
			changes.push(topic)
		}
		applied++
	}
	return { added, removed, applied, rejection: null }
}

async function lockAcceptedEdits(scope: EditScope, edits: TeamTopicEdit[]) {
	// Validate in submission order before taking any Topic locks.
	const submittedTopicIds = edits.map((edit) => edit.topicId)
	const initial = acceptedEdits(scope, edits, await readEditTopics(scope, submittedTopicIds))
	if (!initial.applied) {
		return initial
	}

	// Lock in ID order and recheck access under those locks.
	const acceptedTopicIds = submittedTopicIds.slice(0, initial.applied)
	await lockTopics(scope.transaction, acceptedTopicIds)
	// Lock the Team after its Topics and recheck leadership after any concurrent membership change.
	await scope.transaction.select({ id: teams.id }).from(teams).where(eq(teams.id, scope.teamId)).for("update")
	scope.isLeader = isLeaderRole(await toTeamRole(scope.userId, scope.teamId, scope.transaction))
	const current = await readEditTopics(scope, acceptedTopicIds)
	// Reject an edit authorized by a previous owner even if the editor still leads the Team.
	for (const topic of [...initial.removed, ...initial.added]) {
		if (current.get(topic.id)?.ownerId !== topic.ownerId) {
			throw new TopicOwnerChangedError()
		}
	}
	const accepted = acceptedEdits(scope, edits.slice(0, initial.applied), current)
	return { ...accepted, rejection: accepted.rejection ?? initial.rejection }
}

async function attachTopics({ transaction, teamId }: EditScope, candidates: HeldTopic[]) {
	if (!candidates.length) {
		return []
	}
	// Read existing shares and all owners who lead this Team in one round each.
	const candidateTopicIds = candidates.map((topic) => topic.id)
	const owners = [...new Set(candidates.map((topic) => topic.ownerId))]
	const shares = await transaction
		.select({ id: teamTopics.topicId })
		.from(teamTopics)
		.where(and(eq(teamTopics.teamId, teamId), inArray(teamTopics.topicId, candidateTopicIds)))
	// Limit the role lookup to owners of submitted Topics.
	const leaders = await transaction
		.select({ id: teamMembers.userId })
		.from(teamMembers)
		.where(
			and(
				eq(teamMembers.teamId, teamId),
				eq(teamMembers.role, "leader"),
				eq(teamMembers.isActive, true),
				inArray(teamMembers.userId, owners),
			),
		)

	// Preserve already attached Topics and put new ownership only on a leader's unowned Topic.
	const sharedTopicIds = new Set(shares.map((row) => row.id))
	const leaderIds = new Set(leaders.map((row) => row.id))
	const added = candidates.filter((topic) => topic.teamId !== teamId && !sharedTopicIds.has(topic.id))
	const transferredTopicIds = new Set(
		added.filter((topic) => !topic.teamId && leaderIds.has(topic.ownerId)).map((topic) => topic.id),
	)
	const topicsToShare = added.filter((topic) => !transferredTopicIds.has(topic.id))
	// Claim the owners’ unattached Topics together.
	if (transferredTopicIds.size) {
		await transaction
			.update(topics)
			.set({ teamId })
			.where(and(inArray(topics.id, [...transferredTopicIds]), isNull(topics.teamId)))
	}

	// Write all new shares together.
	if (topicsToShare.length) {
		await transaction.insert(teamTopics).values(topicsToShare.map((topic) => ({ teamId, topicId: topic.id })))
	}
	return added
}

// Promote the oldest remaining share led by the Topic's owner.
async function releaseOwnedTopics(transaction: DbTransaction, teamId: string, ownedTopicIds: string[]) {
	if (!ownedTopicIds.length) {
		return []
	}
	// Choose each successor in share order, breaking ties by Team ID.
	const next = await transaction
		.selectDistinctOn([teamTopics.topicId], { topicId: teamTopics.topicId, teamId: teamTopics.teamId })
		.from(teamTopics)
		.innerJoin(topics, eq(topics.id, teamTopics.topicId))
		// Match the owner’s leadership on the candidate Team.
		.innerJoin(
			teamMembers,
			and(
				eq(teamMembers.teamId, teamTopics.teamId),
				eq(teamMembers.userId, topics.ownerId),
				eq(teamMembers.isActive, true),
				eq(teamMembers.role, "leader"),
			),
		)
		.where(inArray(teamTopics.topicId, ownedTopicIds))
		.orderBy(teamTopics.topicId, teamTopics.createdAt, teamTopics.teamId)

	// Update owners in one statement, then remove only the shares that became ownership.
	const cases = next.map((row) => sql`when ${row.topicId} then ${row.teamId}`)
	const owner = cases.length ? sql`case ${topics.id} ${sql.join(cases, sql` `)} else null end` : null
	const released = await transaction
		.update(topics)
		.set({ teamId: owner })
		.where(and(eq(topics.teamId, teamId), inArray(topics.id, ownedTopicIds)))
		.returning({ topicId: topics.id })
	// Remove the share only when it became ownership.
	if (next.length) {
		const pairs = next.map((row) => sql`(${row.topicId},${row.teamId})`)
		await transaction
			.delete(teamTopics)
			.where(sql`(${teamTopics.topicId},${teamTopics.teamId}) in (${sql.join(pairs, sql`, `)})`)
	}
	return released
}

async function detachTopics(transaction: DbTransaction, teamId: string, removed: Pick<HeldTopic, "id" | "teamId">[]) {
	if (!removed.length) {
		return new Set<string>()
	}
	// Release the Team's own Topics and its shares before checking remaining access.
	const requestedIds = removed.map((topic) => topic.id)
	const deletedShares = await transaction
		.delete(teamTopics)
		.where(and(eq(teamTopics.teamId, teamId), inArray(teamTopics.topicId, requestedIds)))
		.returning({ topicId: teamTopics.topicId })
	const released = await releaseOwnedTopics(
		transaction,
		teamId,
		removed.filter((topic) => topic.teamId === teamId).map((topic) => topic.id),
	)

	// Ignore repeated removals so a later direct subscription survives a retry.
	return new Set([...deletedShares, ...released].map(({ topicId }) => topicId))
}

async function deactivateTeamSubscriptions(transaction: DbTransaction, teamId: string, detachedTopicIds: string[]) {
	if (!detachedTopicIds.length) {
		return []
	}
	// Preserve the owner's subscription and delivery through any other active membership.
	const activeTeamMemberIds = transaction
		.select({ id: teamMembers.userId })
		.from(teamMembers)
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
	const activeMember = and(eq(teamMembers.userId, subscriptions.subscriberUserId), eq(teamMembers.isActive, true))
	// Keep subscriptions through Teams that share the Topic.
	const sharingTeamMembership = transaction
		.select({ id: teamTopics.topicId })
		.from(teamTopics)
		.innerJoin(teamMembers, eq(teamMembers.teamId, teamTopics.teamId))
		.where(and(eq(teamTopics.topicId, subscriptions.topicId), activeMember))
	// Keep active members of the owning Team.
	const owningTeamMembership = transaction
		.select({ id: topics.id })
		.from(topics)
		.innerJoin(teamMembers, eq(teamMembers.teamId, topics.teamId))
		.where(and(eq(topics.id, subscriptions.topicId), activeMember))
	// Always keep the Topic owner.
	const topicOwnership = transaction
		.select({ id: topics.id })
		.from(topics)
		.where(and(eq(topics.id, subscriptions.topicId), eq(topics.ownerId, subscriptions.subscriberUserId)))

	// Recount only Topics whose subscriptions changed.
	const deactivated = await transaction
		.update(subscriptions)
		.set({ isActive: false, isEmailEnabled: false })
		.where(
			and(
				inArray(subscriptions.topicId, detachedTopicIds),
				inArray(subscriptions.subscriberUserId, activeTeamMemberIds),
				notExists(sharingTeamMembership),
				notExists(owningTeamMembership),
				notExists(topicOwnership),
			),
		)
		.returning({ topicId: subscriptions.topicId, subscriberUserId: subscriptions.subscriberUserId })
	await updateTopicSubscriberCounts([...new Set(deactivated.map((row) => row.topicId))], transaction)
	return deactivated
}

/** Apply distinct edits together. The caller separates repeated changes to the same Topic. */
export function saveTeamTopicBatch(userId: string, teamId: string, edits: TeamTopicEdit[]) {
	return db.transaction(async (transaction) => {
		// Check the submitted edits before locking their Topics.
		const isLeader = isLeaderRole(await toTeamRole(userId, teamId, transaction))
		const scope = { transaction, userId, teamId, isLeader }
		const { added, removed, applied, rejection } = await lockAcceptedEdits(scope, edits)

		// Keep all effects inside the transaction except events and cache invalidation.
		const attached = await attachTopics(scope, added)
		const activated = await subscribeTeamToTopics(transaction, teamId, attached)
		const detachedIds = await detachTopics(transaction, teamId, removed)
		const deactivated = await deactivateTeamSubscriptions(transaction, teamId, [...detachedIds])
		const detached = removed.filter((topic) => detachedIds.has(topic.id))
		return { attached, activated, removed: detached, deactivated, applied, rejection }
	})
}
