// the dedupe pass over the relevant Resources: a content hash catches a copy and a near-duplicate embedding catches
// a rewrite, against what this Scan let through and what the Topic judged in an earlier Scan
import { toChunks } from "@carlnotes/contracts/arrays"
import { toOneLineText } from "@carlnotes/contracts/text"
import { db } from "@carlnotes/db"
import { resources } from "@carlnotes/db/schema/scans"
import { cosineSimilarity } from "ai"
import { and, eq, notInArray, sql } from "drizzle-orm"
import { toFallbackTitle } from "../ingest/normalize"
import type { RelevantResource, Resource } from "./filter"
import { toJudgedResourceFilter } from "./filteredFindings"
import { type ResourceOutcome, type ReviewOutcome, trackOutcomes } from "./track"

// how close two embeddings must be for the later Resource to count as a duplicate of the earlier one
const NEAR_DUPLICATE_DISTANCE = 0.05

// the content hashes and embeddings this Scan dedupes each new Resource against
export type DedupeKeys = { contentHashes: Set<string>; embeddings: number[][] }

// the Topic, the Resources the dedupe walks in ranked order, the Scan's candidates, its running totals, and the url
// Sources' own pages, which it passes through
type DedupeResourcesOptions = {
	topicId: string
	relevantResources: RelevantResource[]
	candidateIds: string[]
	reviewOutcome: ReviewOutcome
	urlSourcePageIds: Set<string>
}

type StoredResourceMatch = { hasSameHash: boolean; isNearDuplicate: boolean }

// the stored Resources a candidate is compared with: the ones the Topic has judged, without this Scan's candidates
type StoredDedupeScope = { topicId: string; candidateIds: string[] }

/**
 * Drops the relevant Resources that duplicate one this Scan already let through or one the Topic judged in an earlier
 * Scan, returning the rest in ranked order. A Resource that only another Topic's Scan stored drops nothing.
 * This walk stays sequential, so the highest-ranked member of a duplicate set is the one that wins the slot.
 * A url Source's own page is never dropped.
 */
export async function dedupeResources({
	topicId,
	relevantResources,
	candidateIds,
	reviewOutcome,
	urlSourcePageIds,
}: DedupeResourcesOptions): Promise<Resource[]> {
	const dedupeKeys: DedupeKeys = { contentHashes: new Set(), embeddings: [] }
	const resourcesToScore: Resource[] = []
	const hashes: { id: string; hash: string }[] = []
	const storedResourceMatchesById = await loadStoredResourceMatches(
		relevantResources.filter((item) => !urlSourcePageIds.has(item.resource.id)),
		{ topicId, candidateIds },
	)

	// each Resource compares against what came before it, so the dedupe keys grow as the walk goes
	for (const relevantResource of relevantResources) {
		// a url Source's own page goes on to the model. its title is often only its url's last path segment
		if (urlSourcePageIds.has(relevantResource.resource.id)) {
			resourcesToScore.push(relevantResource.resource)
			continue
		}

		// any other Resource is dropped if it duplicates one before it, and kept otherwise
		const dedupeOutcome = dedupeResource(
			relevantResource,
			storedResourceMatchesById.get(relevantResource.resource.id),
			dedupeKeys,
		)
		if (dedupeOutcome) {
			trackOutcomes(reviewOutcome, dedupeOutcome)
			await reviewOutcome.onResourceConsidered?.(relevantResource.resource.url, {
				reviewOutcome: "rejected",
				reviewReason: dedupeOutcome.reason,
			})
			continue
		}
		// prepare the resource and collect its content hash
		const resource = toResourceWithContentHash(relevantResource.resource)
		if (resource.contentHash && hasNativeText(resource)) {
			hashes.push({ id: resource.id, hash: resource.contentHash })
		}
		// queue the resource for scoring
		resourcesToScore.push(resource)
	}

	// Finish the queued rejections before publishing any winners.
	await reviewOutcome.flushDuplicateLinks?.()

	// Only winners publish hashes. Keep the ranked walk independent of database result order.
	for (const batch of toChunks(hashes, 500)) {
		const rows = batch.map(({ id, hash }) => sql`(${id}::text,${hash}::text)`)
		await db
			.update(resources)
			.set({ contentHash: sql`accepted.hash` })
			.from(sql`(values ${sql.join(rows, sql`,`)}) as accepted(id,hash)`)
			.where(eq(resources.id, sql`accepted.id`))
	}
	// still best-first, which is the order the paid pass uses for its limit
	return resourcesToScore
}

// run one relevant Resource through both dedupe stages, returning a filtered outcome or null when it is no duplicate
function dedupeResource(
	relevantResource: RelevantResource,
	storedResourceMatch: StoredResourceMatch | undefined,
	dedupeKeys: DedupeKeys,
): Extract<ResourceOutcome, { status: "filtered" }> | null {
	const { resource, embedding } = relevantResource
	// the content hash over the native text, only when the Resource has content. empty rows must not collapse to one hash
	const contentHash = hasNativeText(resource) ? toContentHash(resource.title, resource.snippet) : null

	// stage 1 checks for a content-level duplicate, of a candidate this Scan let through or of a Resource that the Topic
	// judged in an earlier Scan
	if (contentHash !== null) {
		const isHashDuplicate = dedupeKeys.contentHashes.has(contentHash) || storedResourceMatch?.hasSameHash
		if (isHashDuplicate) {
			return { status: "filtered", reason: "duplicate content" }
		}
	}

	// stage 2 checks for a near-duplicate, of a candidate this Scan let through or of a Resource that the Topic judged
	// in an earlier Scan
	const isNearDuplicateResource =
		embedding !== null && (hasNearDuplicateKey(dedupeKeys, embedding) || storedResourceMatch?.isNearDuplicate)
	if (isNearDuplicateResource) {
		return { status: "filtered", reason: "near-duplicate" }
	}

	// Compare lower-ranked candidates with the keys we have already accepted.
	if (contentHash !== null) {
		dedupeKeys.contentHashes.add(contentHash)
	}

	// the vector that a lower-ranked candidate is measured against
	if (embedding) {
		dedupeKeys.embeddings.push(embedding)
	}
	return null
}

/**
 * Computes the hash that will be saved with the batch.
 */
function toResourceWithContentHash(resource: Resource): Resource {
	return {
		...resource,
		contentHash: hasNativeText(resource) ? toContentHash(resource.title, resource.snippet) : resource.contentHash,
	}
}

// Compare batches to judged rows only. Exact cosine distance and hash precedence stay unchanged.
async function loadStoredResourceMatches(
	items: RelevantResource[],
	{ topicId, candidateIds }: StoredDedupeScope,
): Promise<Map<string, StoredResourceMatch>> {
	// group matches by resource
	const matchesByResourceId = new Map<string, StoredResourceMatch>()
	const judged = and(toJudgedResourceFilter(topicId), notInArray(resources.id, candidateIds))
	for (const batch of toChunks(items, 100)) {
		// prepare the hash and embedding inputs
		const values = batch.flatMap(({ resource, embedding }) => {
			const hash = hasNativeText(resource) ? toContentHash(resource.title, resource.snippet) : null
			if (!hash && !embedding) {
				return []
			}
			// build a comparison row
			return [sql`(${resource.id}::text,${hash}::text,${embedding ? JSON.stringify(embedding) : null}::vector)`]
		})
		if (!values.length) {
			continue
		}
		// load matches for the batch
		const rows = await db
			.select({
				id: sql<string>`candidate.id`,
				hasSameHash: sql<boolean>`candidate.hash is not null and exists (select 1 from ${resources} where ${judged} and ${resources.contentHash}=candidate.hash)`,
				isNearDuplicate: sql<boolean>`candidate.embedding is not null and exists (select 1 from ${resources} where ${judged} and ${resources.embedding} <=> candidate.embedding < ${NEAR_DUPLICATE_DISTANCE})`,
			})
			.from(sql`(values ${sql.join(values, sql`,`)}) as candidate(id,hash,embedding)`)
		for (const row of rows) {
			matchesByResourceId.set(row.id, row)
		}
	}
	return matchesByResourceId
}

/**
 * Whether a candidate is a near-duplicate of one this Scan already let through.
 */
export function hasNearDuplicateKey(dedupeKeys: DedupeKeys, embedding: number[]): boolean {
	// cosine similarity is the complement of the distance the stored query orders by, so both paths share one threshold
	return dedupeKeys.embeddings.some((keyEmbedding) => isNearDuplicate(1 - cosineSimilarity(embedding, keyEmbedding)))
}

// whether a Resource includes any ingester-native text to hash and embed like a title or a snippet
function hasNativeText(resource: Resource): boolean {
	// a personal link whose title was read off its url has no text of its own
	if (
		resource.personalSourceScoreBonus &&
		!resource.snippet?.trim() &&
		resource.title === toFallbackTitle(resource.url, null)
	) {
		return false
	}

	// any other Resource has text if it has a title or a snippet
	return Boolean(resource.title?.trim() || resource.snippet?.trim())
}

/**
 * A stable sha256 over the normalized native text, so content-level duplicates hash alike across sources.
 */
export function toContentHash(title: string | null, snippet: string | null): string {
	// normalize then hash. empty parts are fine, this only needs to be deterministic
	const text = normalizeText(`${title ?? ""}\n${snippet ?? ""}`)
	return new Bun.CryptoHasher("sha256").update(text).digest("hex")
}

/**
 * Lowercase and collapse whitespace so that trivial formatting differences don't defeat the hash.
 */
export function normalizeText(text: string): string {
	return toOneLineText(text.toLowerCase())
}

/**
 * Whether a cosine distance is close enough to mark a near-duplicate resource.
 */
export function isNearDuplicate(distance: number): boolean {
	return distance < NEAR_DUPLICATE_DISTANCE
}
