// the ranked topic memories a prompt reads: a Topic's active set ordered by feedback, relevance, and importance
import { toNamedTopicMemoryText } from "@carlnotes/contracts/topicMemories"
import { TOPIC_MEMORY_FINDING_LIMIT, TOPIC_MEMORY_PROMPT_LIMIT } from "@carlnotes/contracts/topicMemoryWork"
import { and, cosineDistance, desc, eq, inArray, sql } from "drizzle-orm"
import { db } from "./index"
import { scans } from "./schema/scans"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories } from "./schema/topicMemories"
import { topics } from "./schema/topics"
import {
	canGroupTopicMemory,
	TOPIC_MEMORY_FEEDBACK_PER_PROMPT,
	type TopicMemoryPromptFeedback,
	toActiveTopicMemories,
	topicMemoryCorrection,
	topicMemoryIsSaved,
	topicMemoryPromptFeedback,
} from "./topicMemories"
import { groupTopicMemories, preferTopicMemoryRepresentative } from "./topicMemoryGroups"

// a saved topic memory ranks first in a prompt, then a corrected one
const feedbackPriority = sql`case when ${topicMemoryIsSaved} then 0 when ${topicMemoryCorrection} is not null then 1 else 2 end`

// one group of topic memories as a prompt reads it
type RankedTopicMemory = {
	text: string
	correction: string | null
	factDate: string | null
	feedback: TopicMemoryPromptFeedback[]
	findingIds: string[]
	lastSeenAt: Date
}

/**
 * Selects a bounded prompt slice. Cosine distance is exact over this Topic's active set.
 */
export async function loadRankedTopicMemories({
	topicId,
	embeddings = [],
	isPublicOnly,
}: {
	topicId: string
	embeddings?: number[][]
	isPublicOnly?: boolean
}): Promise<RankedTopicMemory[]> {
	// the best match to any chapter leads within its feedback tier
	const distances = embeddings.map((embedding) => cosineDistance(topicMemories.embedding, embedding))
	const relevance =
		distances.length > 0
			? [
					sql`case when ${topicMemories.embeddingModel} = ${TOPIC_MEMORY_EMBEDDING_MODEL}
			then least(${sql.join(distances, sql`, `)}) end asc nulls last`,
				]
			: []
	const publicOnly = isPublicOnly
		? sql`exists (select 1 from ${topics} where ${topics.id} = ${topicMemories.topicId} and ${topics.visibility} = 'public')`
		: undefined
	// Rank only IDs and grouping keys. A row without a grouping vector is its own bucket.
	const order = sql.join(
		[
			feedbackPriority,
			...relevance,
			desc(topicMemories.importance),
			desc(topicMemories.updatedAt),
			sql`${topicMemories.id}`,
		],
		sql`, `,
	)
	const bucket = sql`case when ${canGroupTopicMemory()}
    then jsonb_build_array(${topicMemories.subject},${topicMemories.claimType},${topicMemories.value})
    else jsonb_build_array(${topicMemories.id}) end`
	// Keep the activity and visibility checks in the ranked set.
	const ranked = db.$with("ranked_memories").as(
		db
			.select({
				id: topicMemories.id,
				bucket: bucket.as("memory_bucket"),
				position: sql<number>`row_number() over (order by ${order})`.as("memory_position"),
			})
			.from(topicMemories)
			.where(and(toActiveTopicMemories(topicId), eq(topicMemories.needsReview, false), publicOnly)),
	)

	// Each bucket contributes at least one group. Keep all candidates from the first twenty buckets.
	const bestBuckets = db
		.select({ bucket: ranked.bucket })
		.from(ranked)
		.groupBy(ranked.bucket)
		.orderBy(sql`min(${ranked.position})`)
		.limit(TOPIC_MEMORY_PROMPT_LIMIT)
	// Only the three-part claim keys represent groups with usable vectors.
	const groupEmbedding = sql<
		number[] | null
	>`case when jsonb_array_length(${ranked.bucket})=3 then ${topicMemories.embedding} end`
		.mapWith(topicMemories.embedding)
		.as("group_embedding")

	// Load wording, evidence and feedback only for the surviving IDs.
	const rankedTopicMemoryRows = await db
		.with(ranked)
		.select({
			id: topicMemories.id,
			text: topicMemories.text,
			subject: topicMemories.subject,
			claimType: topicMemories.claimType,
			value: topicMemories.value,
			embeddingModel: topicMemories.embeddingModel,
			embedding: groupEmbedding,
			correction: topicMemoryCorrection,
			factDate: topicMemories.factDate,
			person: topicMemories.person,
			feedback: topicMemoryPromptFeedback.as("prompt_feedback"),
			findingIds: sql<string[]>`${topicMemories.findingIds}[1:${TOPIC_MEMORY_FINDING_LIMIT}]`,
			lastSeenAt: scans.startedAt,
		})
		.from(ranked)
		.innerJoin(topicMemories, eq(topicMemories.id, ranked.id))
		.innerJoin(scans, eq(scans.id, topicMemories.lastSeenScanId))
		.where(inArray(ranked.bucket, bestBuckets))
		.orderBy(ranked.position)
	// use the Journal grouping and retain each group's bounded feedback and source links
	return groupTopicMemories(rankedTopicMemoryRows, preferTopicMemoryRepresentative)
		.slice(0, TOPIC_MEMORY_PROMPT_LIMIT)
		.flatMap((group) => {
			const [first] = group
			if (!first) {
				return []
			}
			// the group's first member gives the prompt row its wording, and a correction of any member applies to it
			return [
				{
					text: toNamedTopicMemoryText(first.text, first.person) ?? first.text,
					correction: group.find(({ correction }) => correction !== null)?.correction ?? null,
					factDate: first.factDate,
					person: first.person,
					lastSeenAt: first.lastSeenAt,
					feedback: group.flatMap(({ feedback }) => feedback).slice(0, TOPIC_MEMORY_FEEDBACK_PER_PROMPT),
					findingIds: [...new Set(group.flatMap(({ findingIds }) => findingIds))].slice(0, TOPIC_MEMORY_FINDING_LIMIT),
				},
			]
		})
}
