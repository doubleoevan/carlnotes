// Read exact matches for the Scan before the first write, then revisit affected keys under the Topic lock.
import { areTopicMemoryDatesCompatible, toMostPreciseTopicMemoryDate } from "@carlnotes/contracts/topicMemoryWork"
import type { DbTransaction } from "@carlnotes/db"
import { scans } from "@carlnotes/db/schema/scans"
import { topicMemories } from "@carlnotes/db/schema/topicMemories"
import { topicMemoryCorrection } from "@carlnotes/db/topicMemories"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import type { EmbeddedTopicMemoryWrite } from "./applyTopicMemoryWrite"
import { normalizeTopicMemoryValue, toTopicMemorySubject } from "./topicMemoryOperations"

const TOPIC_MEMORY_EXACT_CANDIDATE_LIMIT = 128
export type ExactTopicMemory = Awaited<ReturnType<typeof exactCandidates>>[number]

// A single repair or a key changed earlier in this transaction needs a fresh read.
export async function loadExactTopicMemory(
	transaction: DbTransaction,
	topicId: string,
	write: EmbeddedTopicMemoryWrite,
	excludeId?: string,
) {
	return (await readExactMatches(transaction, topicId, [write], excludeId)).get(write)
}

// A prior write can move a date or archive another value of the same subject and type.
export async function preloadExactTopicMemories(
	transaction: DbTransaction,
	topicId: string,
	writes: EmbeddedTopicMemoryWrite[],
) {
	const additions = writes.filter((write) => write.reconciliation?.operation !== "update")
	const matches = await readExactMatches(transaction, topicId, additions)
	const touched = new Set<string>()
	return (write: EmbeddedTopicMemoryWrite) => {
		// A Journal update may also move an existing row whose old key was omitted from the model prompt.
		if (write.reconciliation?.operation === "update") {
			matches.clear()
			return
		}
		// Recheck a key once an earlier write may have changed it.
		const key = JSON.stringify([toTopicMemorySubject(write.subject, write.person), write.claimType])
		if (touched.has(key) || !matches.has(write)) {
			return
		}
		touched.add(key)
		// Null means a known miss. Undefined requests a live lookup.
		return matches.get(write) ?? null
	}
}

async function readExactMatches(
	transaction: DbTransaction,
	topicId: string,
	writes: EmbeddedTopicMemoryWrite[],
	excludeId?: string,
) {
	const matches = new Map<EmbeddedTopicMemoryWrite, ExactTopicMemory | undefined>()
	if (!writes.length) {
		return matches
	}
	// Use stable positions rather than flattening the payload into individual predicates.
	const keys = writes.map((write, position) => ({
		position,
		key_subject: toTopicMemorySubject(write.subject, write.person),
		key_kind: write.claimType,
		key_date: write.factDate,
		key_value: normalizeTopicMemoryValue(write.value),
	}))
	const claim = transaction
		.select({
			position: sql<number>`position`.as("position"),
			subject: sql<string>`key_subject`.as("key_subject"),
			kind: sql<string>`key_kind`.as("key_kind"),
			day: sql<string | null>`key_date`.as("key_date"),
			value: sql<string>`key_value`.as("key_value"),
		})
		.from(
			sql`jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) as keys(position int,key_subject text,key_kind text,key_date text,key_value text)`,
		)
		.as("claim")
	// Keep the earliest match order stable through the lateral join.
	const candidate = exactCandidates(transaction, topicId, excludeId).as("candidate")
	const rows = await transaction
		.select()
		.from(claim)
		.crossJoinLateral(candidate)
		.orderBy(
			claim.position,
			sql`${candidate.status} = 'active' desc`,
			desc(candidate.lastSeenAt),
			desc(candidate.lastSeenScanId),
			candidate.id,
		)
	const byPosition = Map.groupBy(rows, (row) => row.claim.position)
	for (const [index, write] of writes.entries()) {
		const candidates = byPosition.get(index)?.map((row) => row.candidate) ?? []
		matches.set(write, chooseMatch(candidates, write.factDate, excludeId))
	}
	return matches
}

function exactCandidates(transaction: DbTransaction, topicId: string, excludeId?: string) {
	const firstScans = transaction.select({ id: scans.id, startedAt: scans.startedAt }).from(scans).as("first_brew")
	return transaction
		.select({
			id: topicMemories.id,
			status: topicMemories.status,
			text: topicMemories.text,
			value: topicMemories.value,
			factDate: topicMemories.factDate,
			updatedAt: topicMemories.updatedAt,
			importance: topicMemories.importance,
			findingIds: topicMemories.findingIds,
			firstScanId: topicMemories.firstScanId,
			firstSeenAt: sql<Date>`${firstScans.startedAt}`.mapWith(scans.startedAt).as("first_seen_at"),
			lastSeenScanId: topicMemories.lastSeenScanId,
			lastSeenAt: sql<Date>`${scans.startedAt}`.mapWith(scans.startedAt).as("last_seen_at"),
			hasCorrection: sql<boolean>`${topicMemoryCorrection} is not null`.as("has_correction"),
			embedding: topicMemories.embedding,
			embeddingModel: topicMemories.embeddingModel,
		})
		.from(topicMemories)
		.innerJoin(firstScans, eq(firstScans.id, topicMemories.firstScanId))
		.innerJoin(scans, eq(scans.id, topicMemories.lastSeenScanId))
		.where(
			and(
				eq(topicMemories.topicId, topicId),
				eq(topicMemories.subject, sql`claim.key_subject`),
				eq(topicMemories.claimType, sql`claim.key_kind`),
				sql`(claim.key_date is null or ${topicMemories.factDate} is null or ${topicMemories.factDate} = claim.key_date
					or ${topicMemories.factDate} like claim.key_date || '-%' or claim.key_date like ${topicMemories.factDate} || '-%')`,
				eq(topicMemories.value, sql`claim.key_value`),
				excludeId ? sql`${topicMemories.id} <> ${excludeId}` : undefined,
				eq(topicMemories.isAtomic, true),
				eq(topicMemories.needsReview, false),
				inArray(topicMemories.status, ["active", "outdated"]),
				isNull(topicMemories.replacedById),
			),
		)
		.orderBy(
			sql`${topicMemories.status} = 'active' desc`,
			desc(scans.startedAt),
			desc(topicMemories.lastSeenScanId),
			topicMemories.id,
		)
		.limit(TOPIC_MEMORY_EXACT_CANDIDATE_LIMIT + 1)
}

function chooseMatch(candidates: ExactTopicMemory[], factDate: string | null, excludeId?: string) {
	// a large candidate set may hide a conflict beyond the rows we can safely read
	if (candidates.length > TOPIC_MEMORY_EXACT_CANDIDATE_LIMIT) {
		return undefined
	}
	// a coarse or undated observation must never bridge conflicting dated occurrences
	const mostPrecise = candidates.reduce(
		(date, candidate) => toMostPreciseTopicMemoryDate(date, candidate.factDate),
		factDate,
	)
	const first = candidates[0]
	return first &&
		(!excludeId || first.status === "active") &&
		candidates.every(({ factDate }) => areTopicMemoryDatesCompatible(mostPrecise, factDate))
		? first
		: undefined
}
