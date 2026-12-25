// the grouped queries of a user's topics, teams and storage and of a team's members, topics and spend. the admin
// console's tables sort and total by them, and a page's rows select their own ids from them

import { db } from "@carlnotes/db"
import { chatAttachments, chatTurns } from "@carlnotes/db/schema/chat"
import { EMBED_DIMENSIONS, findings, resources, scans } from "@carlnotes/db/schema/scans"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import { toScanCostWithPodcastEpisode } from "@carlnotes/db/topicMonthCosts"
import { and, count, eq, gte, inArray, isNotNull, type SQL, sql } from "drizzle-orm"
import { type AnyPgColumn, unionAll } from "drizzle-orm/pg-core"

// the bytes one embedded Resource attributes. a float4 dimension is four bytes wide
const EMBED_BYTES = EMBED_DIMENSIONS * 4

/**
 * Groups every topic by its owner, with how many topics each user owns.
 */
export function toTopicCountsByUserQuery() {
	return db
		.select({ userId: topics.ownerId, topicCount: count().as("topic_count") })
		.from(topics)
		.groupBy(topics.ownerId)
		.as("user_topic_counts")
}

/**
 * Groups every active membership by its user, with how many teams each user belongs to.
 */
export function toTeamCountsByUserQuery() {
	return db
		.select({ userId: teamMembers.userId, teamCount: count().as("team_count") })
		.from(teamMembers)
		.where(eq(teamMembers.isActive, true))
		.groupBy(teamMembers.userId)
		.as("user_team_counts")
}

/**
 * Sums the attributed storage of each user in bytes, for the users given or for every user: distinct Resource content
 * and embeddings, attachments across their topics, and the chat attachments they kept.
 */
export function toStorageByUserQuery(userIds?: string[]) {
	// limit a read to the users given
	const toUserFilter = (userColumn: AnyPgColumn): SQL | undefined =>
		userIds ? inArray(userColumn, userIds) : undefined

	// distinct (owner, resource) pairs so the same Resource in two of a user's topics counts once
	const userResources = db
		.selectDistinct({ userId: topics.ownerId, resourceId: findings.resourceId })
		.from(topics)
		.innerJoin(findings, eq(findings.topicId, topics.id))
		.where(toUserFilter(topics.ownerId))
		.as("user_resources")

	// a Resource's content bytes, plus its embedding's if it has one
	const embeddingBytes = sql`case when ${resources.embedding} is not null then ${sql.raw(String(EMBED_BYTES))} else 0 end`
	const contentBytes = db
		.select({
			userId: sql<string>`${userResources.userId}`.as("storage_user_id"),
			byteCount:
				sql<number>`coalesce(${resources.contentBytes}, octet_length(coalesce(${resources.content}, ''))) + ${embeddingBytes}`.as(
					"byte_count",
				),
		})
		.from(userResources)
		.innerJoin(resources, eq(resources.id, userResources.resourceId))

	// attachments count toward the topic's owner, and a kept chat attachment toward the user who kept it
	const topicAttachmentBytes = db
		.select({
			userId: sql<string>`${topics.ownerId}`.as("storage_user_id"),
			byteCount: sql<number>`${attachments.byteSize}`.as("byte_count"),
		})
		.from(topics)
		.innerJoin(attachments, eq(attachments.topicId, topics.id))
		.where(toUserFilter(topics.ownerId))
	const chatAttachmentBytes = db
		.select({
			userId: sql<string>`${chatAttachments.userId}`.as("storage_user_id"),
			byteCount: sql<number>`${chatAttachments.byteSize}`.as("byte_count"),
		})
		.from(chatAttachments)
		.where(toUserFilter(chatAttachments.userId))

	// every byte count summed by user
	const storedBytes = unionAll(contentBytes, topicAttachmentBytes, chatAttachmentBytes).as("stored_bytes")
	return db
		.select({
			userId: storedBytes.userId,
			attributedBytes: sql<number>`sum(${storedBytes.byteCount})`.mapWith(Number).as("attributed_bytes"),
		})
		.from(storedBytes)
		.groupBy(storedBytes.userId)
		.as("user_storage")
}

/**
 * Groups every active membership by its team, with how many members each team has.
 */
export function toMemberCountsByTeamQuery() {
	return db
		.select({ teamId: teamMembers.teamId, memberCount: count().as("member_count") })
		.from(teamMembers)
		.where(eq(teamMembers.isActive, true))
		.groupBy(teamMembers.teamId)
		.as("team_member_counts")
}

/**
 * Counts each team's topics: the ones it owns, plus the ones shared with it that it does not own.
 */
export function toTopicCountsByTeamQuery() {
	const teamTopicRows = unionAll(
		db
			.select({ teamId: sql<string>`${topics.teamId}`.as("topic_team_id") })
			.from(topics)
			.where(isNotNull(topics.teamId)),
		db
			.select({ teamId: sql<string>`${teamTopics.teamId}`.as("topic_team_id") })
			.from(teamTopics)
			.innerJoin(topics, eq(topics.id, teamTopics.topicId))
			.where(sql`${topics.teamId} is distinct from ${teamTopics.teamId}`),
	).as("team_topic_rows")
	return db
		.select({ teamId: teamTopicRows.teamId, topicCount: count().as("topic_count") })
		.from(teamTopicRows)
		.groupBy(teamTopicRows.teamId)
		.as("team_topic_counts")
}

/**
 * Sums each team's scan and chat spend since a time, in cents: the scans and chat on the topics it owns, and the chat
 * in its own room.
 */
export function toSpendByTeamQuery(spentSince: Date) {
	// each scan's cost with what it led to, and each topic chat turn's cost, beside the topic's team
	const scanCosts = db
		.select({
			teamId: sql<string>`${topics.teamId}`.as("spend_team_id"),
			spendKind: sql<string>`'scan'`.as("spend_kind"),
			cost: sql<string>`${toScanCostWithPodcastEpisode()}`.as("cost"),
		})
		.from(scans)
		.innerJoin(topics, eq(topics.id, scans.topicId))
		.where(and(isNotNull(topics.teamId), gte(scans.startedAt, spentSince)))
	const topicChatCosts = db
		.select({
			teamId: sql<string>`${topics.teamId}`.as("spend_team_id"),
			spendKind: sql<string>`'topic_chat'`.as("spend_kind"),
			cost: sql<string>`${chatTurns.cost}`.as("cost"),
		})
		.from(chatTurns)
		.innerJoin(topics, eq(topics.id, chatTurns.topicId))
		.where(and(isNotNull(topics.teamId), gte(chatTurns.createdAt, spentSince)))

	// only chat room turns count. a member's private team conversation spends on their own meter alone
	const teamChatRoomCosts = db
		.select({
			teamId: sql<string>`${chatTurns.teamId}`.as("spend_team_id"),
			spendKind: sql<string>`'team_chat_room'`.as("spend_kind"),
			cost: sql<string>`${chatTurns.cost}`.as("cost"),
		})
		.from(chatTurns)
		.where(and(isNotNull(chatTurns.teamId), eq(chatTurns.kind, "chat_room"), gte(chatTurns.createdAt, spentSince)))

	// round each kind to cents, then add the two chat kinds
	const teamCosts = unionAll(scanCosts, topicChatCosts, teamChatRoomCosts).as("team_costs")
	const toKindCents = (spendKind: string): SQL =>
		sql`round(coalesce(sum(${teamCosts.cost}) filter (where ${teamCosts.spendKind} = ${spendKind}), 0) * 100)`
	return db
		.select({
			teamId: teamCosts.teamId,
			scanSpendCents: toKindCents("scan").mapWith(Number).as("scan_spend_cents"),
			chatSpendCents: sql`${toKindCents("topic_chat")} + ${toKindCents("team_chat_room")}`
				.mapWith(Number)
				.as("chat_spend_cents"),
		})
		.from(teamCosts)
		.groupBy(teamCosts.teamId)
		.as("team_spend")
}
