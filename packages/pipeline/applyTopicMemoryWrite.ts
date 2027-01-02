// applies exact structured facts under the Topic lock
import { toMostPreciseTopicMemoryDate, toNewestTopicMemoryFindingIds } from "@carlnotes/contracts/topicMemoryWork"
import type { DbTransaction } from "@carlnotes/db"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories, topicMemoryDecisions } from "@carlnotes/db/schema/topicMemories"
import { toTopicMemorySimilarity } from "@carlnotes/db/topicMemoryGroups"
import { and, eq, sql } from "drizzle-orm"
import { applyTopicMemoryJournalUpdate } from "./applyTopicMemoryJournalUpdate"
import { type ExactTopicMemory, loadExactTopicMemory } from "./exactTopicMemories"
import { copyTopicMemoryFeedback } from "./topicMemoryCleanup"
import {
	normalizeTopicMemoryValue,
	type TopicMemoryWrite,
	toTopicMemoryPersonMatchKey,
	toTopicMemorySubject,
} from "./topicMemoryOperations"
import type { TopicMemoryReconciliation } from "./topicMemoryReconciliation"
import { loadTopicMemoryReplacementCandidate } from "./topicMemoryReplacements"

export type EmbeddedTopicMemoryWrite = TopicMemoryWrite & {
	embedding: number[]
	findingIds: string[]
	reconciliation?: Exclude<TopicMemoryReconciliation, { operation: "noOp" }>
}
export type TopicMemoryMergedPair = { candidate: string; matched: string; cosine: number | null; source: string }

// one checked claim to write, the Scan it came from, and the Topic it belongs to
export type ApplyTopicMemoryWriteOptions = {
	write: EmbeddedTopicMemoryWrite
	scanId: string
	startedAt: Date
	firstScan?: { id: string; startedAt: Date }
	topicId: string
	now: Date
	// the merged pairs to add to, a reviewed replacement, and the stored row if the claim is one already
	mergedPairs?: TopicMemoryMergedPair[]
	replacement?: TopicMemoryReplacementCandidate
	existingRowId?: string
	// whether the Topic's rejected topic memories already withhold this write, if its caller read that for a whole
	// Scan's writes at once
	isRejected?: boolean
	exactMatch?: ExactTopicMemory | null
}

/** Combines an exact value and only replaces a claim with a current semantic approval. */
export async function applyTopicMemoryWrite(
	transaction: DbTransaction,
	options: ApplyTopicMemoryWriteOptions,
): Promise<string | undefined> {
	// use the same person identity for rejected wording and the exact subject key
	const { write, topicId } = options
	const personMatchKey = toTopicMemoryPersonMatchKey(write.person)
	const subject = toTopicMemorySubject(write.subject, write.person)
	const value = normalizeTopicMemoryValue(write.value)
	// a rejected topic memory withholds the claim, read here unless the caller read it for all of a Scan's writes
	const isRejected =
		options.isRejected ?? (await loadRejectedTopicMemoryWrites(transaction, topicId, [write])).has(write)
	if (isRejected) {
		return
	}

	// a model-confirmed update goes to the row it names
	if (write.reconciliation?.operation === "update") {
		return applyTopicMemoryJournalUpdate(transaction, options, write.reconciliation)
	}

	// match the value as well as the earliest keys so another value cannot mask an exact match
	const existing =
		options.exactMatch === undefined
			? await loadExactTopicMemory(transaction, topicId, write, options.existingRowId)
			: options.exactMatch
	// an explicit add stays separate when the model saw distinct claims sharing structured fields
	const canCombine =
		write.reconciliation?.operation !== "add" ||
		write.reconciliation.combineWithExactMatch ||
		(existing && normalizeTopicMemoryValue(existing.text) === normalizeTopicMemoryValue(write.text))
	if (existing && canCombine) {
		return combineTopicMemoryEvidence(transaction, options, existing, isNewerTopicMemoryObservation(options, existing))
	}
	// a stored row with no exact match stays as it is
	if (options.existingRowId) {
		return options.existingRowId
	}

	// recheck the exact snapshot the model reviewed after acquiring the Topic lock
	const reviewed = options.replacement
	const current = reviewed ? await loadTopicMemoryReplacementCandidate(options, transaction) : undefined
	const replacement = reviewed && current && isSameReplacementCandidate(reviewed, current) ? current : undefined
	return insertTopicMemoryValue(transaction, options, { subject, value, personMatchKey, replacement })
}

type TopicMemoryReplacementCandidate = Pick<
	ExactTopicMemory,
	"id" | "text" | "factDate" | "value" | "lastSeenScanId" | "lastSeenAt" | "updatedAt" | "embedding" | "embeddingModel"
>

function isNewerTopicMemoryObservation(
	{ scanId, startedAt }: Pick<ApplyTopicMemoryWriteOptions, "scanId" | "startedAt">,
	{ lastSeenAt, lastSeenScanId }: Pick<ExactTopicMemory, "lastSeenAt" | "lastSeenScanId">,
): boolean {
	return startedAt > lastSeenAt || (startedAt.getTime() === lastSeenAt.getTime() && scanId > lastSeenScanId)
}

function isSameReplacementCandidate(
	previous: TopicMemoryReplacementCandidate,
	current: TopicMemoryReplacementCandidate,
): boolean {
	return (
		previous.id === current.id &&
		previous.text === current.text &&
		previous.factDate === current.factDate &&
		// neither its value nor its evidence moved since the review
		previous.value === current.value &&
		previous.lastSeenScanId === current.lastSeenScanId &&
		previous.updatedAt.getTime() === current.updatedAt.getTime()
	)
}

async function combineTopicMemoryEvidence(
	transaction: DbTransaction,
	options: ApplyTopicMemoryWriteOptions,
	existing: ExactTopicMemory,
	isNewer: boolean,
): Promise<string> {
	const { write, scanId, startedAt, firstScan = { id: scanId, startedAt }, now } = options
	// keep both original statements and union their evidence on the survivor, which keeps its newest Finding ids
	const findingIds = toNewestTopicMemoryFindingIds(existing.findingIds, write.findingIds)
	const factDate = toMostPreciseTopicMemoryDate(existing.factDate, write.factDate)
	const hasNewEvidence = write.findingIds.some((findingId) => !existing.findingIds.includes(findingId))
	// a statement is archived only if its wording or its date is new: the survivor's own wording with more evidence
	// is not, and neither is a wording that this Scan already archived
	const isSameStatement = write.text === existing.text && factDate === existing.factDate
	const revisited =
		isSameStatement ||
		(!hasNewEvidence &&
			factDate === existing.factDate &&
			(await hasArchivedObservation(transaction, options, existing.id)))
	// save the actual incoming claim with its own evidence before promoting its contents to the survivor
	if (options.existingRowId) {
		await transaction
			.update(topicMemories)
			.set({ status: "outdated", replacedById: existing.id, updatedAt: now })
			.where(eq(topicMemories.id, options.existingRowId))
		await copyTopicMemoryFeedback(transaction, { targetId: existing.id, sourceIds: [options.existingRowId] })
		await saveExactDecision(transaction, options, existing, existing.id, "merge", options.existingRowId)
	} else if (!revisited) {
		// a new statement of the fact is kept as an outdated row under the survivor
		const archived = await insertTopicMemoryValue(transaction, options, {
			subject: toTopicMemorySubject(write.subject, write.person),
			value: normalizeTopicMemoryValue(write.value),
			personMatchKey: toTopicMemoryPersonMatchKey(write.person),
			archivedUnderId: existing.id,
		})
		if (!archived) {
			throw new Error("Could not preserve the combined topic memory")
		}
		await saveExactDecision(transaction, options, existing, existing.id, "merge", archived)
	}
	// the survivor takes the union of the evidence, the more precise date, and the wider Scan range
	await transaction
		.update(topicMemories)
		.set({
			factDate,
			status: "active",
			updatedAt: now,
			importance: Math.max(existing.importance, write.importance),
			firstScanId: existing.firstSeenAt > firstScan.startedAt ? firstScan.id : existing.firstScanId,
			lastSeenScanId: isNewer ? scanId : existing.lastSeenScanId,
			findingIds,
		})
		.where(eq(topicMemories.id, existing.id))
	return existing.id
}

async function hasArchivedObservation(
	transaction: DbTransaction,
	{ write, topicId, scanId }: ApplyTopicMemoryWriteOptions,
	survivorId: string,
): Promise<boolean> {
	const [archived] = await transaction
		.select({ id: topicMemories.id })
		.from(topicMemories)
		.where(
			and(
				eq(topicMemories.topicId, topicId),
				eq(topicMemories.lastSeenScanId, scanId),
				eq(topicMemories.replacedById, survivorId),
				eq(topicMemories.text, write.text),
				sql`${topicMemories.factDate} is not distinct from ${write.factDate}`,
			),
		)
		.limit(1)
	return Boolean(archived)
}

async function insertTopicMemoryValue(
	transaction: DbTransaction,
	options: ApplyTopicMemoryWriteOptions,
	{
		subject,
		value,
		personMatchKey,
		replacement,
		archivedUnderId,
	}: {
		subject: string
		value: string
		personMatchKey: string | null
		replacement?: TopicMemoryReplacementCandidate
		archivedUnderId?: string
	},
): Promise<string | undefined> {
	const { write, topicId, scanId, startedAt, firstScan = { id: scanId, startedAt }, now } = options

	// distinct facts start active, including facts discovered in older brews
	const [added] = await transaction
		.insert(topicMemories)
		.values({
			topicId,
			kind: write.kind,
			text: write.text,
			factDate: write.factDate,
			person: write.person,
			personMatchKey,
			subject,
			claimType: write.claimType,
			value,
			isAtomic: true,
			findingIds: write.findingIds,
			importance: write.importance,
			embedding: write.embedding,
			embeddingModel: TOPIC_MEMORY_EMBEDDING_MODEL,
			firstScanId: firstScan.id,
			lastSeenScanId: scanId,
			status: archivedUnderId ? "outdated" : "active",
			replacedById: archivedUnderId,
			updatedAt: now,
		})
		.returning({ id: topicMemories.id })
	if (added && replacement) {
		// ratings stay on the claim the reader saw
		await transaction
			.update(topicMemories)
			.set({ status: "outdated", replacedById: added.id, updatedAt: now })
			.where(eq(topicMemories.id, replacement.id))
		await saveExactDecision(transaction, options, replacement, added.id, "replace")
	}
	return added?.id
}

// retain both immutable texts for the blinded evaluation
async function saveExactDecision(
	transaction: DbTransaction,
	{ write, scanId, mergedPairs }: ApplyTopicMemoryWriteOptions,
	match: TopicMemoryReplacementCandidate,
	memoryId: string,
	kind: "merge" | "replace",
	archivedId?: string,
): Promise<void> {
	const cosine =
		match.embeddingModel === TOPIC_MEMORY_EMBEDDING_MODEL
			? toTopicMemorySimilarity(write.embedding, match.embedding)
			: null
	await transaction.insert(topicMemoryDecisions).values({
		scanId,
		memoryId,
		matchMemoryId: archivedId ?? match.id,
		kind,
		source: kind === "replace" ? "model" : "exact",
		cosine,
		candidateText: write.text,
		matchText: match.text,
	})
	if (kind === "merge") {
		mergedPairs?.push({ candidate: write.text, matched: match.text, cosine, source: "exact" })
	}
}

/**
 * Returns the writes that a rejected topic memory of the Topic withholds: one with the same wording for the same
 * person, ignoring case and whitespace. One read covers every write of a Scan.
 */
export async function loadRejectedTopicMemoryWrites(
	transaction: DbTransaction,
	topicId: string,
	writes: EmbeddedTopicMemoryWrite[],
): Promise<Set<EmbeddedTopicMemoryWrite>> {
	if (writes.length === 0) {
		return new Set()
	}
	// each write's place in the list, its wording, and its person, as one json value
	const claims = JSON.stringify(
		writes.map(({ text, person }, index) => ({ index, text, personMatchKey: toTopicMemoryPersonMatchKey(person) })),
	)
	// a rejected row withholds a claim with its wording for the same person. both sides are normalized in sql
	const hasSameWording = sql`${topicMemories.personMatchKey} is not distinct from claim."personMatchKey"
		and lower(regexp_replace(trim(${topicMemories.text}), '[[:space:]]+', ' ', 'g')) =
			lower(regexp_replace(trim(claim.text), '[[:space:]]+', ' ', 'g'))`
	// one statement compares every write with the Topic's rejected rows
	const { rows } = await transaction.execute<{ index: number }>(sql`
		select distinct claim.index
		from jsonb_to_recordset(${claims}::jsonb) as claim(index int, text text, "personMatchKey" text)
		inner join ${topicMemories} on ${topicMemories.topicId} = ${topicId}
			and ${topicMemories.status} = 'rejected' and ${hasSameWording}
	`)
	return new Set(rows.flatMap(({ index }) => writes[index] ?? []))
}
