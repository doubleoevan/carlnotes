// Find the nearest groups for one extraction or an entire Journal comparison batch.

import type { TopicMemoryPerson } from "@carlnotes/contracts/topicMemories"
import { TOPIC_MEMORY_GROUP_CANDIDATE_LIMIT, TOPIC_MEMORY_NEIGHBOR_LIMIT } from "@carlnotes/contracts/topicMemoryWork"
import { db } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"

import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories } from "@carlnotes/db/schema/topicMemories"
import {
	type TopicMemoryPromptFeedback,
	topicMemoryGroupingColumns,
	topicMemoryPromptFeedback,
} from "@carlnotes/db/topicMemories"
import { groupTopicMemories } from "@carlnotes/db/topicMemoryGroups"
import { and, cosineDistance, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm"

type TopicMemoryRow = typeof topicMemories.$inferSelect
/**
 * Returns at most five active or outdated neighbors, with rejected topic memories excluded.
 */
export async function loadTopicMemoryNeighbors(
	topicId: string,
	embedding: number[],
	{ activeOnly = false }: { activeOnly?: boolean } = {},
): Promise<
	(Pick<TopicMemoryRow, "id" | "kind" | "text" | "status" | "factDate" | "isAtomic"> & {
		person: TopicMemoryPerson | null
		lastSeenAt: Date
		updatedAt: Date
		feedback: TopicMemoryPromptFeedback[]
	})[]
> {
	// shortlist by distance before running grouping windows and reading feedback
	const distance = cosineDistance(topicMemories.embedding, embedding)
	return nearestGroups(await neighborQuery(topicId, distance, activeOnly))
}

// Keep the window that supplies grouping vectors inside each candidate's shortlist.
function neighborQuery(topicId: string, distance: SQL, activeOnly: boolean) {
	const nearest = db.$with("nearest_topic_memories").as(
		db
			.select({ id: topicMemories.id, distance: distance.as("distance") })
			.from(topicMemories)
			.where(
				and(
					eq(topicMemories.topicId, topicId),
					isNotNull(topicMemories.subject),
					isNotNull(topicMemories.claimType),
					inArray(topicMemories.status, activeOnly ? ["active"] : ["active", "outdated"]),
					isNull(topicMemories.replacedById),
					eq(topicMemories.embeddingModel, TOPIC_MEMORY_EMBEDDING_MODEL),
					eq(topicMemories.isAtomic, true),
					eq(topicMemories.needsReview, false),
				),
			)
			.orderBy(distance, topicMemories.id)
			.limit(TOPIC_MEMORY_GROUP_CANDIDATE_LIMIT),
	)
	return db
		.with(nearest)
		.select({
			id: topicMemories.id,
			kind: topicMemories.kind,
			text: topicMemories.text,
			factDate: topicMemories.factDate,
			person: topicMemories.person,
			isAtomic: topicMemories.isAtomic,
			feedback: topicMemoryPromptFeedback.as("feedback"),
			status: topicMemories.status,
			lastSeenAt: scans.startedAt,
			updatedAt: topicMemories.updatedAt,
			...topicMemoryGroupingColumns(),
			distance: nearest.distance,
		})
		.from(nearest)
		.innerJoin(topicMemories, eq(topicMemories.id, nearest.id))
		.innerJoin(scans, eq(scans.id, topicMemories.lastSeenScanId))
		.orderBy(nearest.distance, nearest.id)
}

type NeighborRows = Awaited<ReturnType<typeof neighborQuery>>
function nearestGroups(candidates: NeighborRows) {
	// one row a group, nearest first, without its grouping columns
	return groupTopicMemories(candidates)
		.slice(0, TOPIC_MEMORY_NEIGHBOR_LIMIT)
		.flatMap(([first]) => {
			if (!first) {
				return []
			}
			const {
				distance: _distance,
				subject: _subject,
				claimType: _claimType,
				value: _value,
				embedding: _embedding,
				embeddingModel: _model,
				...row
			} = first
			return [row]
		})
}

/** Read each candidate's nearest active groups in a single indexed request. */
export async function loadTopicMemoryNeighborLists(topicId: string, embeddings: number[][]) {
	if (!embeddings.length) {
		return []
	}
	const values = embeddings.map((embedding, index) => sql`(${index}::int,${JSON.stringify(embedding)}::vector)`)
	const distance = sql<number>`${topicMemories.embedding} <=> candidate.embedding`
	const nearest = neighborQuery(topicId, distance, true).as("nearest")
	// Keep the candidate vector out of the returned rows.
	const rows = await db
		.select({
			position: sql<number>`candidate.position`,
			id: nearest.id,
			kind: nearest.kind,
			text: nearest.text,
			factDate: nearest.factDate,
			person: nearest.person,
			isAtomic: nearest.isAtomic,
			feedback: nearest.feedback,
			status: nearest.status,
			lastSeenAt: nearest.lastSeenAt,
			updatedAt: nearest.updatedAt,
			subject: nearest.subject,
			claimType: nearest.claimType,
			value: nearest.value,
			embeddingModel: nearest.embeddingModel,
			embedding: nearest.embedding,
			distance: nearest.distance,
		})
		.from(sql`(values ${sql.join(values, sql`,`)}) as candidate(position,embedding)`)
		.crossJoinLateral(nearest)
		.orderBy(sql`candidate.position`, nearest.distance, nearest.id)
	// Apply the same grouping and five-row limit independently to each result.
	const lists: NeighborRows[] = embeddings.map(() => [])
	for (const { position, ...row } of rows) {
		lists[position]?.push(row)
	}
	return lists.map(nearestGroups)
}
