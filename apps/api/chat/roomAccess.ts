// one chat room and the member's access to it, read before a message is posted, streamed, or deleted

import { db } from "@carlnotes/db"
import { toTeamHoldsTopicFilter } from "@carlnotes/db/contentFilters"
import { teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, isNull, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import { toTeamRole } from "../team/members"

/**
 * Returns the chat room a user may use, or null if it must answer like a missing one.
 */
export async function loadChatRoom(
	userId: string | null,
	topicId: string | null,
	teamId: string,
): Promise<{ topic: typeof topics.$inferSelect | null; teamId: string } | null> {
	if (!userId) {
		return null
	}

	// the team's own chat room needs only the team to exist
	let topic: typeof topics.$inferSelect | null = null
	if (topicId === null) {
		const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId))
		if (!team) {
			return null
		}
	} else {
		// a topic chat room needs a topic that the team owns or holds a share of
		const teamHoldsTopicFilter = toTeamHoldsTopicFilter(teamId, topicId)
		if (!teamHoldsTopicFilter) {
			return null
		}

		// the topic, read only if the team holds it
		const [topicRow] = await db
			.select()
			.from(topics)
			.where(and(eq(topics.id, topicId), teamHoldsTopicFilter))

		// a topic the team does not hold opens no chat room
		if (!topicRow) {
			return null
		}
		topic = topicRow
	}

	// team membership alone opens the chat room. ownership without membership does not
	return (await toTeamRole(userId, teamId)) ? { topic, teamId } : null
}

// the chat room's topic side of a filter: one topic's chat room, or the team's own chat room stored with no topic
export function toTopicFilter(column: PgColumn, topicId: string | null): SQL {
	return topicId === null ? isNull(column) : eq(column, topicId)
}
