// what a Topic's reactions and comments count for in a Scan: each Finding's weighted reaction signal, and the Findings
// that hold someone's comment. no text is read here
import { COMMENT_SIGNAL, REACTION_SIGNAL } from "@carlnotes/contracts/sourceScoring"
import { db } from "@carlnotes/db"
import { toVisibleAuthorFilter } from "@carlnotes/db/contentFilters"
import { accountSignalWeightSql } from "@carlnotes/db/inviteLimits"
import { findings } from "@carlnotes/db/schema/scans"
import { comments, reactions } from "@carlnotes/db/schema/social"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, isNotNull, sql } from "drizzle-orm"

// one thing a user did on a Finding, as the signal reads it: a reaction, or one or more comments
export type ReactionSignalRow = { findingId: string; userId: string; kind: "reaction" | "comment" }

/**
 * Returns each Finding's reaction signal: the sum of what its users did, a comment weighing more than a reaction,
 * each times its author's account weight. An author with no weight counts for nothing.
 */
export function toFindingReactionSignals(
	reactionSignalRows: ReactionSignalRow[],
	accountSignalWeights: Map<string, number>,
): Map<string, number> {
	// add each row's weighted signal to its Finding's sum
	const findingReactionSignals = new Map<string, number>()
	for (const { findingId, userId, kind } of reactionSignalRows) {
		const reactionSignal =
			(kind === "comment" ? COMMENT_SIGNAL : REACTION_SIGNAL) * (accountSignalWeights.get(userId) ?? 0)
		findingReactionSignals.set(findingId, (findingReactionSignals.get(findingId) ?? 0) + reactionSignal)
	}
	return findingReactionSignals
}

/**
 * Loads the reaction signal of each of a Topic's Findings that has a reaction or a comment. A user's comments on one
 * Finding count once, however many they wrote. An author under an admin block, or in a user block with the Topic's
 * owner, is left out.
 */
export function findingReactionSignals(topicId: string, ownerId: string) {
	// Count each visible reaction and each distinct commenter per Finding.
	const reactionRows = db
		.select({
			findingId: sql<string>`${findings.id}`.as("finding_id"),
			userId: sql<string>`${reactions.userId}`.as("author_id"),
			points: sql<number>`${REACTION_SIGNAL}::integer`.as("points"),
		})
		.from(reactions)
		.innerJoin(findings, eq(reactions.findingId, findings.id))
		.where(and(eq(findings.topicId, topicId), toVisibleAuthorFilter(ownerId, reactions.userId)))
	const commentRows = db
		.selectDistinct({
			findingId: sql<string>`${findings.id}`.as("finding_id"),
			userId: sql<string>`${comments.authorUserId}`.as("author_id"),
			points: sql<number>`${COMMENT_SIGNAL}::integer`.as("points"),
		})
		.from(comments)
		.innerJoin(findings, eq(comments.findingId, findings.id))
		.where(
			and(
				eq(findings.topicId, topicId),
				isNotNull(comments.authorUserId),
				toVisibleAuthorFilter(ownerId, comments.authorUserId),
			),
		)
	// Keep missing accounts at zero and sum in the database.
	const contributions = db.$with("contributions").as(reactionRows.unionAll(commentRows))
	return db
		.with(contributions)
		.select({
			findingId: contributions.findingId,
			signal: sql<number>`sum(${contributions.points} * (${accountSignalWeightSql()}))`.mapWith(Number).as("signal"),
		})
		.from(contributions)
		.leftJoin(users, eq(users.id, contributions.userId))
		.groupBy(contributions.findingId)
		.as("finding_signals")
}
