// the unpaid stages that decide: the Resources worth scoring, the topic context they are measured against, and the
// relevance gate over their embeddings

import { toChunks } from "@carlnotes/contracts/arrays"
import type { PersonalSourceScoreBonus } from "@carlnotes/contracts/sourceScoring"
import { db } from "@carlnotes/db"
import { EMBED_MODEL_NAME, filteredFindings, findings, resources } from "@carlnotes/db/schema/scans"
import { sources } from "@carlnotes/db/schema/topics"
import { EMBED_COST_PER_MILLION_TOKENS, toEstimatedTokens, tokenCost } from "@carlnotes/models/budget"
import { runModelCall } from "@carlnotes/models/modelCallRetry"
import { embedVectors } from "@carlnotes/models/models"
import { type Budget, canSpend, charge } from "@carlnotes/models/scanBudget"
import { reportError } from "@carlnotes/server/monitoring"
import { cosineSimilarity } from "ai"
import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm"
import type { NewResource, PackageRelease } from "../ingest/ingester"
import { toCanonicalUrl } from "../ingest/normalize"
import { loadEarlierFindings } from "./earlierFindings"
import {
	type FilteredResource,
	loadFilteredResources,
	reviewResourceFields,
	toCurrentFilteredFindingFilter,
	toRequiredBonusSql,
} from "./filteredFindings"
import { loadFilteredResourcesInsideLimit } from "./maxTopicFindings"
import type { TopicContext } from "./topicContext"
import { type ResourceOutcome, type ReviewOutcome, trackOutcomes } from "./track"

// the relevance bar each resource kind is measured against
const RELEVANCE_THRESHOLDS: Record<Resource["kind"], number> = { read: 0.35, watch: 0.24, listen: 0.24 }

// the text limit that bounds embedding tokens and spend
const MAX_EMBED_CHARS = 8000

// a persisted Resource with the current Topic queue's transient score bonus
export type Resource = FilteredResource["resource"] & {
	embedding?: number[] | null
	embeddingModel?: string | null
	personalSourceScoreBonus?: PersonalSourceScoreBonus
	packageRelease?: PackageRelease & { hasFinding: boolean }
}

// a Resource that cleared the relevance gate, with the embedding and the similarity score that ranks it
export type RelevantResource = { resource: Resource; embedding: number[] | null; similarity: number }

// what the relevance gate makes of one Resource: a relevant one for the ranked pass, or an outcome to record now
type RelevanceGateOutcome = { status: "relevant"; relevantResource: RelevantResource } | ResourceOutcome

// the outcome of the batch embed pass: the vectors it produced by resource id, and the candidates whose batch failed
type EmbeddedBatchOutcome = { embeddings: Map<string, number[]>; failedIds: Set<string> }

// how many candidates go into one embed batch. embedMany splits further if the provider's own per-call limit is lower
const EMBED_BATCH_SIZE = 100

/**
 * The stored Resource rows this Scan discovered that are worth scoring. A Resource already scored for this Topic is excluded,
 * so a re-scan never pays to score the same article twice, and so is a page whose Finding the Topic's limit removed, while
 * its filtered finding still holds. A page that a url Source names is the exception. Its content is pulled for every Scan.
 * A page with a current filtered finding that ranks inside the Topic's limit among its Findings is worth scoring again
 * too, which fills an open place.
 */
export async function loadResourcesToReview({
	topicId,
	discoveredResources,
	topicContextHash,
	personalSourceScoreBonuses = new Map(),
}: {
	topicId: string
	discoveredResources: Pick<NewResource, "url">[]
	topicContextHash: string
	personalSourceScoreBonuses?: ReadonlyMap<string, PersonalSourceScoreBonus>
}): Promise<Resource[]> {
	// Include priority pages outside the rotating allowance only if discovered or held by this Topic.
	const discoveredUrls = new Set(discoveredResources.map(({ url }) => url))
	const urlSourcePageUrls = await loadUrlSourcePageUrls(topicId)
	const priorityUrls = new Set([...discoveredUrls, ...urlSourcePageUrls, ...personalSourceScoreBonuses.keys()])
	const resourcesToScore: Resource[] = []
	const filteredResources: FilteredResource[] = []
	for (const urls of toChunks([...priorityUrls], 100)) {
		// Keep both the bonus lists and the discovery predicates local to this page.
		const pageBonuses = new Map<string, PersonalSourceScoreBonus>()
		for (const url of urls) {
			const bonus = personalSourceScoreBonuses.get(url)
			if (bonus) {
				pageBonuses.set(url, bonus)
			}
		}
		// Compare the stored score with the contribution for this page.
		const requiredBonus = toRequiredBonusSql(pageBonuses)
		const storedReviewMatch = { topicId, topicContextHash, requiredBonus }

		// the Resources already reviewed against this context and content, and the Resources rated thumbs down.
		// a Resource rated thumbs down never scores again
		const reviewedResourceIds = db
			.select({ id: findings.resourceId })
			.from(findings)
			.innerJoin(resources, eq(findings.resourceId, resources.id))
			.where(
				and(
					eq(findings.topicId, topicId),
					or(
						and(
							eq(findings.reviewedContextHash, topicContextHash),
							sql`${findings.reviewedContentHash} is not distinct from ${resources.contentHash}`,
							sql`${findings.personalSourceScoreBonus} >= ${requiredBonus}`,
						),
						eq(findings.rating, "down"),
					),
				),
			)

		// the Resources whose Finding the Topic's limit removed, while their filtered findings still hold
		const filteredResourceIds = db
			.select({ id: filteredFindings.resourceId })
			.from(filteredFindings)
			.innerJoin(resources, eq(filteredFindings.resourceId, resources.id))
			.where(toCurrentFilteredFindingFilter(storedReviewMatch))

		// a Resource is worth scoring when no Finding has reviewed it against this context and content, and no filtered
		// finding holds for it. a url Source's own page is re-read every Scan, whatever it scored last time
		const needsScoring = or(
			and(notInArray(resources.id, reviewedResourceIds), notInArray(resources.id, filteredResourceIds)),
			inArray(resources.url, urlSourcePageUrls),
		)

		// Restrict undiscovered priority pages to Findings already held by the Topic.
		const topicResourceIds = db.select({ id: findings.resourceId }).from(findings).where(eq(findings.topicId, topicId))
		const discovered = urls.filter((url) => discoveredUrls.has(url))
		const downRated = db
			.select({ id: findings.resourceId })
			.from(findings)
			.where(and(eq(findings.topicId, topicId), eq(findings.rating, "down")))
		// Read only the fields shared by the gate and fetch.
		const [candidates, filtered] = await Promise.all([
			db
				.select(reviewResourceFields)
				.from(resources)
				.where(
					and(
						inArray(resources.url, urls),
						or(inArray(resources.url, discovered), inArray(resources.id, topicResourceIds)),
						notInArray(resources.id, downRated),
						needsScoring,
					),
				),
			loadFilteredResources(discovered, storedReviewMatch),
		])
		resourcesToScore.push(...candidates)
		filteredResources.push(...filtered)
	}
	// Rank all rediscovered filtered pages together across discovery batches.
	resourcesToScore.push(...(await loadEarlierFindings(topicId, topicContextHash, priorityUrls)))
	filteredResources.sort((first, second) => second.relevanceScore - first.relevanceScore)
	const filteredResourcesInsideLimit = await loadFilteredResourcesInsideLimit(topicId, filteredResources)

	// a url Source's own page with a filtered row is already among the rows
	const resourceIdsToScore = new Set(resourcesToScore.map((resource) => resource.id))
	return [
		...resourcesToScore,
		...filteredResourcesInsideLimit.filter((resource) => !resourceIdsToScore.has(resource.id)),
	]
}

/**
 * Loads the canonical urls of a Topic's url Sources, which are the urls of the pages those Sources read.
 */
export async function loadUrlSourcePageUrls(topicId: string): Promise<string[]> {
	// the Topic's url Sources
	const urlSources = await db
		.select({ config: sources.config })
		.from(sources)
		.where(and(eq(sources.topicId, topicId), eq(sources.kind, "url")))

	// each saved url in the canonical form that the url ingester stores its page under
	return urlSources
		.map((urlSource) => urlSource.config?.url)
		.filter((url): url is string => typeof url === "string")
		.map(toCanonicalUrl)
}

/**
 * Gates ordinary candidates by embedding and passes matched Personal sources links directly to review.
 * Embedding is the only metered work here, so a candidate past the Scan's limit is deferred instead of being embedded.
 * A candidate in gateExemptResourceIds passes whatever it measures: a Resource the Topic already holds a Finding for,
 * a url Source's own page, and a page that an earlier Scan scored against this same context. Personal-source candidates
 * need no embedding.
 */
export async function gateResources(
	resourcesToReview: Resource[],
	topicContext: TopicContext,
	reviewOutcome: ReviewOutcome,
	budget: Budget,
	litellmApiKey?: string,
	stopSignal?: AbortSignal,
	gateExemptResourceIds: Set<string> = new Set(),
): Promise<RelevantResource[]> {
	// Fetch stored vectors for this gate batch alone and release the rejected ones immediately.
	const relevantResources: RelevantResource[] = []
	for (const candidates of toChunks(resourcesToReview, EMBED_BATCH_SIZE)) {
		if (stopSignal?.aborted) {
			break
		}
		// Reuse vectors before scheduling any paid embedding work.
		const batch = await loadGateBatch(candidates)
		const embeddedBatchOutcome = await embedMissingVectors(batch, budget, litellmApiKey, stopSignal)
		for (const resource of batch) {
			// a stopped Scan leaves the rest of the candidates for the next scan instead of walking the list to no end
			if (stopSignal?.aborted) {
				break
			}
			const gateOutcome = gateResource(
				resource,
				embeddedBatchOutcome,
				topicContext,
				gateExemptResourceIds.has(resource.id),
			)
			if (gateOutcome.status === "relevant") {
				relevantResources.push(gateOutcome.relevantResource)
				continue
			}

			// filtered or failed, so it is counted here and never reaches the ranked pass
			trackOutcomes(reviewOutcome, gateOutcome)
			if (gateOutcome.status === "filtered") {
				await reviewOutcome.onResourceConsidered?.(resource.url, {
					reviewOutcome: "rejected",
					reviewReason: gateOutcome.reason,
				})
			}
		}
	}
	// the relevant Resources are still in discovery order. the reviewScan caller ranks them before anything paid runs
	return relevantResources
}

/**
 * Orders queued personal links first, then the priority Resources, then the strongest embedding matches.
 */
export function rankBySimilarity(
	relevantResources: RelevantResource[],
	priorityResourceIds: ReadonlySet<string> = new Set(),
): RelevantResource[] {
	// queued personal links lead, then existing Findings and chosen pages, then embedding relevance
	return [...relevantResources].sort(
		(first, second) =>
			(second.resource.personalSourceScoreBonus ?? 0) - (first.resource.personalSourceScoreBonus ?? 0) ||
			Number(priorityResourceIds.has(second.resource.id)) - Number(priorityResourceIds.has(first.resource.id)) ||
			second.similarity - first.similarity,
	)
}

// Read at most one gate batch of stored vectors.
async function loadGateBatch(candidates: Resource[]): Promise<Resource[]> {
	const missingIds = candidates
		.filter((candidate) => candidate.embedding === undefined)
		.map((candidate) => candidate.id)
	// Fetch only missing vectors and preserve explicit nulls.
	const stored = missingIds.length
		? await db
				.select({ id: resources.id, embedding: resources.embedding, embeddingModel: resources.embeddingModel })
				.from(resources)
				.where(inArray(resources.id, missingIds))
		: []
	const storedById = new Map(stored.map((row) => [row.id, row]))
	// Preserve input order regardless of the query plan.
	return candidates.map((candidate) => ({ ...candidate, ...storedById.get(candidate.id) }))
}

// measure one candidate against the topic context, using its stored vector or the one the batch pass just embedded
function gateResource(
	resource: Resource,
	embeddedBatch: EmbeddedBatchOutcome,
	topicContext: TopicContext,
	isGateExempt: boolean,
): RelevanceGateOutcome {
	// matched personal links reach scoring without another embedding gate
	if (resource.personalSourceScoreBonus) {
		return { status: "relevant", relevantResource: { resource, embedding: resource.embedding ?? null, similarity: 0 } }
	}

	// reuse a Resource's existing global embedding
	const embedding = resource.embedding ?? embeddedBatch.embeddings.get(resource.id)
	if (!embedding) {
		return embeddedBatch.failedIds.has(resource.id) ? { status: "failed" } : { status: "deferred" }
	}

	// the relevance gate, measured against this resource kind's own bar. an exempt Resource goes on to the model
	// whatever it measures
	const similarity = cosineSimilarity(embedding, topicContext.embedding)
	if (!isGateExempt && !isRelevant(similarity, resource.kind)) {
		return { status: "filtered", reason: "below relevance threshold" }
	}

	// the relevant Resource includes its vector too, which the ranked pass dedupes against
	return { status: "relevant", relevantResource: { resource, embedding, similarity } }
}

// embed every candidate with no stored vector, a chunk at a time, stopping when finished or the budget runs out
async function embedMissingVectors(
	resourcesToReview: Resource[],
	budget: Budget,
	litellmApiKey?: string,
	stopSignal?: AbortSignal,
): Promise<EmbeddedBatchOutcome> {
	// only a candidate with no stored vector costs anything to embed
	const embeddedBatchOutcome: EmbeddedBatchOutcome = { embeddings: new Map(), failedIds: new Set() }
	const resourcesWithoutEmbeddings = resourcesToReview.filter(
		(resource) => !resource.embedding && !resource.personalSourceScoreBonus,
	)
	for (let start = 0; start < resourcesWithoutEmbeddings.length; start += EMBED_BATCH_SIZE) {
		// embedding costs money, so check the limit before each chunk
		if (!canSpend(budget, stopSignal)) {
			break
		}
		const resourcesBatch = resourcesWithoutEmbeddings.slice(start, start + EMBED_BATCH_SIZE)
		await embedResourcesBatch(resourcesBatch, embeddedBatchOutcome, budget, litellmApiKey)
	}
	return embeddedBatchOutcome
}

// embed one batch of resources in a single call, storing each vector and charging its estimated cost
async function embedResourcesBatch(
	resourcesBatch: Resource[],
	embeddedBatch: EmbeddedBatchOutcome,
	budget: Budget,
	litellmApiKey?: string,
): Promise<void> {
	try {
		// embed the batch's document texts in one call, returned in the batch's order. a rate limit waits and tries again
		const documentTexts = resourcesBatch.map(embedText)
		const vectors = await runModelCall({
			runAttempt: () => embedVectors(documentTexts, { litellmApiKey, maxRetries: 0 }),
			waitDeadlineAt: budget.modelCallWaitDeadlineAt,
			label: "embedding",
		})

		// Charge each resource separately before saving the vectors together.
		const rows = resourcesBatch.map((resource, index) => {
			// a missing vector means the batch and its results can no longer be paired up
			const embedding = vectors[index]
			if (!embedding) {
				throw new Error(`embed batch returned ${vectors.length} vectors for ${resourcesBatch.length} texts`)
			}
			charge(
				budget,
				"embedding",
				tokenCost(toEstimatedTokens((documentTexts[index] ?? "").length), EMBED_COST_PER_MILLION_TOKENS),
			)
			return { id: resource.id, embedding }
		})
		// Publish the embeddings to the gate only after the complete write succeeds.
		const values = rows.map((row) => sql`(${row.id}::text,${JSON.stringify(row.embedding)}::vector)`)
		await db
			.update(resources)
			.set({ embedding: sql`batch.embedding`, embeddingModel: EMBED_MODEL_NAME })
			.from(sql`(values ${sql.join(values, sql`,`)}) as batch(id,embedding)`)
			.where(eq(resources.id, sql`batch.id`))
		// update the batch with the saved embeddings
		for (const row of rows) {
			embeddedBatch.embeddings.set(row.id, row.embedding)
		}
	} catch (error) {
		// a candidate that never got measured is a Finding the user silently never sees
		for (const resource of resourcesBatch) {
			embeddedBatch.failedIds.add(resource.id)
		}
		console.error(`relevance gate embed batch of ${resourcesBatch.length} failed`, error)
		reportError(error, "embed-filter", { batchSize: String(resourcesBatch.length) })
	}
}

// the document text to embed: the limited title and snippet, falling back to the url when both are empty
function embedText(resource: Pick<Resource, "title" | "snippet" | "url">): string {
	// join title and snippet, then limit the text to bound token limits
	const text = `${resource.title ?? ""}\n${resource.snippet ?? ""}`.trim()
	return (text || resource.url).slice(0, MAX_EMBED_CHARS)
}

/**
 * Whether a similarity clears the resource relevance gate for its Resource kind.
 */
export function isRelevant(similarity: number, kind: Resource["kind"]): boolean {
	return similarity >= RELEVANCE_THRESHOLDS[kind]
}
