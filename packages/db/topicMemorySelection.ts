import { and, eq, inArray, ne, or, type SQL, sql } from "drizzle-orm"
import { alias, type SubqueryWithSelection } from "drizzle-orm/pg-core"
import { toActivatedAfterFilter, toActivatedScanFilter, toPlatformAdminFilter } from "./contentFilters"
import { db, isFindingShown } from "./index"
import { toConvertedPersonalSourcesFilter } from "./personalSourcesAuthority"
import { EMBED_DIMENSIONS, findings, resources, scans } from "./schema/scans"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories, topicMemoryFeedback } from "./schema/topicMemories"
import { topics } from "./schema/topics"
import { scanTopicFilter } from "./topicKindFilters"
import {
	toEligibleTopicMemories,
	topicMemoryGroupingColumns,
	topicMemoryIsSaved,
	topicMemoryRaterCanRate,
} from "./topicMemories"
import { toTopicAccessFilter } from "./topicPermissions"

// limit the transfer even when protected rows exceed the normal retention target
const MAX_TOPIC_MEMORY_ROWS = 10_000
const firstObservationScan = alias(scans, "first_observation")
const lastObservationScan = alias(scans, "last_observation")

export type TopicMemoryScope = {
	topicId: string
	userId: string
	scanId?: string
	currentFindings?: { findingId: string; url: string }[]
}
export type TopicMemoryReadOptions = TopicMemoryScope & {
	embeddings: (number[] | null)[]
	shouldIncludeReplacedTopicMemories?: boolean
	topicMemoryIds?: string[]
}

type TopicMemoryRead = TopicMemoryReadOptions & { findingFilter: SQL | undefined }

// bind the worker to the billed Scan, and private chat to the current live grant
function toTopicMemoryScope({ topicId, userId, scanId, currentFindings }: TopicMemoryScope): SQL | undefined {
	const topicAccessFilter = scanId
		? sql`${topics.ownerId} = ${userId} and exists (select 1 from ${scans} where ${scans.id}=${scanId} and ${scans.topicId}=${topics.id} and ${scans.ownerId}=${userId})`
		: or(eq(topics.visibility, "public"), toTopicAccessFilter(userId), toPlatformAdminFilter(userId))
	// keep unconverted Personal sources private even to another administrator
	const personalSourcesFilter = or(
		ne(topics.visibility, "private"),
		eq(topics.ownerId, userId),
		toConvertedPersonalSourcesFilter(),
	)
	return and(
		eq(topics.id, topicId),
		scanTopicFilter,
		topicAccessFilter,
		personalSourcesFilter,
		toCurrentFindingsFilter({ topicId, userId, currentFindings }),
	)
}

// recheck each supplied Finding and its URL in the same statement as the live Topic grant
function toCurrentFindingsFilter({ topicId, userId, currentFindings }: TopicMemoryScope): SQL | undefined {
	if (!currentFindings?.length) {
		return
	}
	const topicFindingFilters = currentFindings.map(({ findingId, url: findingUrl }) =>
		and(eq(findings.id, findingId), eq(resources.url, findingUrl)),
	)
	// keep the check independent of the number of candidate Topic Memories
	const visibleFindingCount = db
		.select({ findingCount: sql`count(*)` })
		.from(findings)
		.innerJoin(resources, eq(resources.id, findings.resourceId))
		.innerJoin(scans, eq(scans.id, findings.scanId))
		.where(
			and(
				eq(findings.topicId, topicId),
				eq(scans.topicId, topicId),
				isFindingShown,
				eq(resources.isUnsafe, false),
				toActivatedScanFilter(userId),
				or(...topicFindingFilters),
			),
		)
	return sql`(${visibleFindingCount}) = ${currentFindings.length}`
}

/**
 * Rechecks the grant without the request's memoized authorization.
 */
export async function canReadTopicMemories(topicMemoryScope: TopicMemoryScope): Promise<boolean> {
	const [authorizedTopic] = await db.select({ id: topics.id }).from(topics).where(toTopicMemoryScope(topicMemoryScope))
	return !!authorizedTopic
}

// keep the full vector on the database side and return one score per input
function toTopicMemorySimilarities(queryEmbeddings: TopicMemoryRead["embeddings"]): SQL<(number | null)[] | null> {
	const topicMemorySimilarities = queryEmbeddings.map((queryEmbedding) =>
		queryEmbedding?.length === EMBED_DIMENSIONS &&
		queryEmbedding.every(Number.isFinite) &&
		queryEmbedding.some((embeddingValue) => embeddingValue !== 0)
			? sql`1 - (${topicMemories.embedding} <=> ${JSON.stringify(queryEmbedding)}::vector)`
			: sql`null::float8`,
	)
	return sql<
		(number | null)[] | null
	>`case when ${topicMemories.embeddingModel} = ${TOPIC_MEMORY_EMBEDDING_MODEL} then array[${sql.join(topicMemorySimilarities, sql`, `)}]::float8[] end`
}

// require current public evidence for this user before returning even a candidate
function toTopicMemoryEvidence({
	userId,
	findingFilter: topicFindingFilter,
}: TopicMemoryRead): SubqueryWithSelection<{ citations: SQL.Aliased<SelectedTopicMemory["citations"]> }, "support"> {
	// look up each linked Finding by ID before checking its visibility
	const linkedTopicFinding = db.select().from(findings).where(sql`${findings.id} = link.id`).limit(1).as("findings")
	const findingEvidence = db
		.select({
			findingId: findings.id,
			url: resources.url,
			title: sql<string>`left(${resources.title},301)`.as("title"),
			snippet: sql<string>`left(${resources.snippet},1001)`.as("snippet"),
			content: sql<string>`left(${resources.content},1001)`.as("content"),
		})
		.from(sql`unnest(${topicMemories.findingIds}) with ordinality as link(id, position)`)
		.innerJoinLateral(linkedTopicFinding, sql`true`)
		.innerJoin(resources, eq(resources.id, findings.resourceId))
		.innerJoin(scans, eq(scans.id, findings.scanId))
		// retain only links this Topic can still show
		.where(
			and(
				topicFindingFilter,
				eq(scans.topicId, topics.id),
				toActivatedScanFilter(userId),
				eq(resources.isUnsafe, false),
			),
		)
		.orderBy(sql`link.position`)
		.limit(5)
		.as("evidence")
	// collect only the permitted citations
	return db
		.select({
			citations: sql<
				SelectedTopicMemory["citations"]
			>`json_agg(json_build_object('findingId',${findingEvidence.findingId},'url',${findingEvidence.url},'title',${findingEvidence.title},'snippet',${findingEvidence.snippet},'content',${findingEvidence.content}))`.as(
				"citations",
			),
		})
		.from(findingEvidence)
		.as("support")
}

/**
 * Reads active or explicitly replaced claims and visible support in one snapshot, without feedback text.
 */
export async function loadTopicMemorySelection(
	topicMemoryRead: TopicMemoryRead,
): Promise<{ topicMemoryRows: SelectedTopicMemory[]; isPartial: boolean }> {
	const {
		topicId,
		userId,
		shouldIncludeReplacedTopicMemories,
		topicMemoryIds,
		embeddings: queryEmbeddings,
	} = topicMemoryRead
	const topicMemoryEvidence = toTopicMemoryEvidence(topicMemoryRead)
	// check authorization in the same statement as activation, grouping columns and evidence
	const topicMemoryRows = await db
		.select({
			id: topicMemories.id,
			text: topicMemories.text,
			factDate: topicMemories.factDate,
			importance: topicMemories.importance,
			replacedById: topicMemories.replacedById,
			status: topicMemories.status,
			firstSeenAt: firstObservationScan.startedAt,
			lastSeenAt: lastObservationScan.startedAt,
			updatedAt: topicMemories.updatedAt,
			// never select the actual note
			isDisputed: sql<boolean>`exists (select 1 from ${topicMemoryFeedback} where ${topicMemoryFeedback.topicMemoryId} = ${topicMemories.id} and ${topicMemoryFeedback.rating} = 'down' and ${topicMemoryRaterCanRate})`,
			isSaved: topicMemoryIsSaved,
			citations: topicMemoryEvidence.citations,
			similarities: toTopicMemorySimilarities(queryEmbeddings),
			...topicMemoryGroupingColumns(512),
		})
		.from(topicMemories)
		.innerJoin(topics, eq(topics.id, topicMemories.topicId))
		.innerJoin(
			firstObservationScan,
			and(eq(firstObservationScan.id, topicMemories.firstScanId), eq(firstObservationScan.topicId, topics.id)),
		)
		.innerJoin(
			lastObservationScan,
			and(eq(lastObservationScan.id, topicMemories.lastSeenScanId), eq(lastObservationScan.topicId, topics.id)),
		)
		.innerJoinLateral(topicMemoryEvidence, sql`${topicMemoryEvidence.citations} is not null`)
		// apply both observation boundaries before grouping
		.where(
			and(
				toTopicMemoryScope(topicMemoryRead),
				toEligibleTopicMemories(topicId, { shouldIncludeReplacedTopicMemories: !!shouldIncludeReplacedTopicMemories }),
				eq(topicMemories.needsReview, false),
				toActivatedAfterFilter(userId, firstObservationScan.startedAt),
				toActivatedAfterFilter(userId, lastObservationScan.startedAt),
				topicMemoryIds ? inArray(topicMemories.id, topicMemoryIds) : undefined,
			),
		)
		.orderBy(topicMemories.id)
		.limit(MAX_TOPIC_MEMORY_ROWS + 1)
	return {
		topicMemoryRows: topicMemoryRows.slice(0, MAX_TOPIC_MEMORY_ROWS),
		isPartial: topicMemoryRows.length > MAX_TOPIC_MEMORY_ROWS,
	}
}

export type SelectedTopicMemory = Pick<
	typeof topicMemories.$inferSelect,
	| "id"
	| "text"
	| "factDate"
	| "importance"
	| "replacedById"
	| "status"
	| "updatedAt"
	| "subject"
	| "claimType"
	| "value"
	| "embeddingModel"
> & {
	firstSeenAt: Date
	lastSeenAt: Date
	embedding: number[] | null
	isSaved: boolean
	isDisputed: boolean
	similarities: (number | null)[] | null
	citations: { findingId: string; url: string; title: string | null; snippet: string | null; content?: string | null }[]
}
