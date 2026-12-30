import { toUrlHost } from "@carlnotes/contracts/sources"
import { db, isCurrentModelEmbedding, isFindingShown } from "@carlnotes/db"
import { toActivatedScanFilter } from "@carlnotes/db/contentFilters"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { getResourceContent } from "@carlnotes/db/store"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray, type SQL, sql } from "drizzle-orm"
import { MAX_RESOURCE_CHARS, MAX_RETRIEVED_FINDINGS } from "./chatRetrievalLimits"
import { embedRetrievalQuery } from "./retrieveDocs"

// how close two findings' question-similarity has to be before recency is used to break their tie
const SIMILARITY_TIE_RANGE = 0.05

// one finding as the model sees it
export type RetrievedFinding = {
	findingId: string
	title: string | null
	url: string
	foundAt: Date
	relevanceScore: number
	relevanceExplanation: string
	text: string
	// the topic the finding belongs to, set on a team chat turn whose findings span topics
	topicName?: string
}

// one topic finding as rankTopicFindings returns it
export type RankedTopicFinding = {
	// the finding and the topic it belongs to
	findingId: string
	topicId: string
	// its resource, and the url's host as its source
	title: string | null
	url: string
	source: string | null
	resourceKind: string
	// when the topic found it and when the resource was published
	foundAt: Date
	publishedAt: Date
	// the review, where the resource's text lives, and how close it is to the query
	relevanceScore: number
	relevanceExplanation: string
	snippet: string | null
	contentKey: string | null
	distance: number
}

/**
 * Ranks a topic's findings closest to a query over the same embedding index and instruction chat retrieval uses, with
 * no resource text read.
 */
export async function searchTopicFindings(
	topicId: string,
	userId: string | null,
	topicFindingQuery: string,
	topicFindingLimit: number,
	litellmApiKey?: string,
): Promise<RankedTopicFinding[]> {
	const findingQueryVector = await embedRetrievalQuery(topicFindingQuery, litellmApiKey)
	return rankTopicFindings([topicId], findingQueryVector, topicFindingLimit, toActivatedScanFilter(userId))
}

/**
 * Returns the topics' findings ranked by how close their resource is to the question, each with its stored text.
 * A team read names each finding's topic and has no scan filter.
 */
export async function retrieveFindings(
	topicIds: string[],
	questionVector: number[],
	{ topicNameById, scanFilter }: { topicNameById?: Map<string, string>; scanFilter?: SQL } = {},
): Promise<RetrievedFinding[]> {
	// rank the findings, then read each resource's text
	const rankedTopicFindings = await rankTopicFindings(topicIds, questionVector, MAX_RETRIEVED_FINDINGS, scanFilter)
	return Promise.all(
		rankedTopicFindings.map(async (rankedTopicFinding) => ({
			findingId: rankedTopicFinding.findingId,
			title: rankedTopicFinding.title,
			url: rankedTopicFinding.url,
			foundAt: rankedTopicFinding.foundAt,
			relevanceScore: rankedTopicFinding.relevanceScore,
			relevanceExplanation: rankedTopicFinding.relevanceExplanation,
			text: (
				await readResourceText(rankedTopicFinding.contentKey, rankedTopicFinding.snippet, MAX_RESOURCE_CHARS)
			).slice(0, MAX_RESOURCE_CHARS),
			topicName: topicNameById?.get(rankedTopicFinding.topicId),
		})),
	)
}

// the findings nearest the question among the resources this model embedded, near-ties broken by recency.
// the topics' findings are collected first and ranked second
async function rankTopicFindings(
	topicIds: string[],
	questionVector: number[],
	topicFindingLimit: number,
	scanFilter?: SQL,
): Promise<RankedTopicFinding[]> {
	// run the ranking query and name each Finding's columns
	const { rows: topicFindingRows } = await db.execute<RankedTopicFindingRow>(
		toRankTopicFindingsQuery(topicIds, questionVector, topicFindingLimit, scanFilter),
	)
	const rankedTopicFindings = topicFindingRows.map(toRankedTopicFinding)

	// break near-ties by recency, then add each Finding's url host as its source
	return toRelevanceThenRecencyOrder(rankedTopicFindings).map((rankedTopicFinding) => ({
		...rankedTopicFinding,
		source: toUrlHost(rankedTopicFinding.url),
	}))
}

// one ranked Finding as the database returns it, by column name
type RankedTopicFindingRow = {
	// the finding and the topic it belongs to, and its resource
	finding_id: string
	topic_id: string
	title: string | null
	url: string
	resource_kind: string
	// when the topic found it and when the resource was published
	found_at: Date
	published_at: Date
	// the review, where the resource's text lives, and how close it is to the question
	relevance_score: number
	relevance_explanation: string
	snippet: string | null
	content_key: string | null
	distance: number
}

/**
 * Returns the ranking query: the topics' shown findings whose resources the current model embedded, collected in a
 * materialized common table expression and ordered by distance.
 */
export function toRankTopicFindingsQuery(
	topicIds: string[],
	questionVector: number[],
	topicFindingLimit: number,
	scanFilter?: SQL,
): SQL {
	// the topics' findings, each with its distance from the question
	const questionVectorLiteral = JSON.stringify(questionVector)
	const topicFindingsQuery = db
		.select({
			findingId: sql`${findings.id}`.as("finding_id"),
			topicId: sql`${findings.topicId}`.as("topic_id"),
			title: sql`${resources.title}`.as("title"),
			url: sql`${resources.url}`.as("url"),
			resourceKind: sql`${resources.kind}`.as("resource_kind"),
			foundAt: sql`${findings.createdAt}`.as("found_at"),
			publishedAt: sql`${resources.createdAt}`.as("published_at"),
			relevanceScore: sql`${findings.relevanceScore}`.as("relevance_score"),
			relevanceExplanation: sql`${findings.relevanceExplanation}`.as("relevance_explanation"),
			snippet: sql`${resources.snippet}`.as("snippet"),
			contentKey: sql`${resources.contentKey}`.as("content_key"),
			distance: sql`${resources.embedding} <=> ${questionVectorLiteral}::vector`.as("distance"),
		})
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.innerJoin(topics, eq(findings.topicId, topics.id))
		.innerJoin(scans, eq(findings.scanId, scans.id))
		.where(
			and(
				inArray(findings.topicId, topicIds),
				eq(scans.topicId, findings.topicId),
				eq(resources.isUnsafe, false),
				isFindingShown,
				isCurrentModelEmbedding,
				scanFilter,
			),
		)

	// the materialized topic findings, then the ranking over them
	return sql`with topic_findings as materialized (${topicFindingsQuery}) select * from topic_findings order by distance limit ${topicFindingLimit}`
}

// convert database names and timestamps to the chat contract
function toRankedTopicFinding(
	topicFindingRow: RankedTopicFindingRow,
): Omit<RankedTopicFinding, "source"> & { distance: number } {
	return {
		findingId: topicFindingRow.finding_id,
		topicId: topicFindingRow.topic_id,
		title: topicFindingRow.title,
		url: topicFindingRow.url,
		resourceKind: topicFindingRow.resource_kind,
		foundAt: new Date(topicFindingRow.found_at),
		publishedAt: new Date(topicFindingRow.published_at),
		relevanceScore: Number(topicFindingRow.relevance_score),
		relevanceExplanation: topicFindingRow.relevance_explanation,
		snippet: topicFindingRow.snippet,
		contentKey: topicFindingRow.content_key,
		distance: Number(topicFindingRow.distance),
	}
}

/**
 * Returns the same Findings closest first, with near-ties broken by recency.
 */
export function toRelevanceThenRecencyOrder<Row extends { distance: number; foundAt: Date }>(
	topicFindingRows: Row[],
): Row[] {
	// distances in one range count as a tie, so recency can decide between them
	const toSimilarityRange = (findingDistance: number): number => Math.floor(findingDistance / SIMILARITY_TIE_RANGE)
	return [...topicFindingRows].sort(
		(firstTopicFinding, secondTopicFinding) =>
			toSimilarityRange(firstTopicFinding.distance) - toSimilarityRange(secondTopicFinding.distance) ||
			secondTopicFinding.foundAt.getTime() - firstTopicFinding.foundAt.getTime(),
	)
}

/**
 * Reads a Resource's stored Markdown, or its snippet if no content was stored or the read failed.
 */
export async function readResourceText(
	resourceContentKey: string | null,
	resourceSnippet: string | null,
	maxResourceChars?: number,
): Promise<string> {
	// a resource that was never offloaded has only its snippet
	if (!resourceContentKey) {
		return resourceSnippet ?? ""
	}

	// read the object, falling back to the snippet if the object is gone or unreadable
	try {
		return await getResourceContent(resourceContentKey, maxResourceChars)
	} catch (resourceReadError) {
		// report the failure and return the snippet instead of the stored content
		console.error(`could not read stored content ${resourceContentKey}`, resourceReadError)
		reportError(resourceReadError, "object-storage")
		return resourceSnippet ?? ""
	}
}
