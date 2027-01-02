// checks stored topic memories once and preserves their feedback across a split
import { toTopicMemoryFactDate } from "@carlnotes/contracts/topicMemories"
import { type DbHandle, type DbTransaction, db } from "@carlnotes/db"
import { hasUnconvertedPersonalSources } from "@carlnotes/db/personalSourcesAuthority"
import { lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories, topicMemoryFeedback } from "@carlnotes/db/schema/topicMemories"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { and, eq } from "drizzle-orm"
import { applyTopicMemoryWrite } from "./applyTopicMemoryWrite"
import {
	type Claim,
	type Feedback,
	loadRepairPage,
	type PreparedRepair,
	type PreparedSingle,
	type PreparedSplit,
	prepareTopicMemoryRepair,
	type RepairCandidate,
	type RepairInput,
	repairFindingIds,
	type StoredTopicMemory,
} from "./prepareTopicMemoryRepairs"
import { inspectTopicMemoryClaims } from "./topicMemoryClaimReview"
import { copyTopicMemoryFeedback, limitActiveTopicMemories } from "./topicMemoryCleanup"
import { loadTopicMemoryFindingEvidence } from "./topicMemoryEvidence"
import { normalizeTopicMemoryValue, toTopicMemoryPersonMatchKey, toTopicMemorySubject } from "./topicMemoryOperations"
import { loadTopicMemoriesToRepair, type RepairScope } from "./topicMemoryRepairRows"
import { loadTopicMemorySubjects, type TopicMemorySubject, toCanonicalTopicMemoryPerson } from "./topicMemorySubjects"

const REPAIR_CONCURRENCY = 4
const REPAIR_CALL_TIMEOUT_MS = 120_000

type RepairCounts = {
	checked: number
	// count the repair outcomes
	single: number
	split: number
	rewritten: number
	retired: number
	// track queued and deferred work
	queued: number
	deferred: number
}
// describe the repair operation
type RepairOutcome = Exclude<keyof RepairCounts, "checked">

type AuditVerdict = "compound" | "incomplete" | "nonclaim"
/**
 * Rechecks live and reusable historical claims. Each completed row is safe to skip on retry.
 */
export async function repairTopicMemoryClaims({
	litellmApiKey,
	signal,
	onPage,
	onlyUnnamed = false,
	compoundIds,
	auditedVerdicts,
	scope,
}: RepairInput & {
	onlyUnnamed?: boolean
	compoundIds?: string[]
	auditedVerdicts?: Record<string, AuditVerdict>
	scope?: RepairScope
	onPage?: (counts: RepairCounts) => void
}): Promise<RepairCounts> {
	// use an audit selection or discover candidates in a stable keyset
	const audited =
		auditedVerdicts ??
		(compoundIds ? Object.fromEntries(compoundIds.map((id) => [id, "compound" as const])) : undefined)
	// scope the audit to selected memories
	const selectedIds = audited ? Object.keys(audited) : undefined
	const subjects = scope ? await loadTopicMemorySubjects(scope.topicId) : []
	let afterId: string | undefined
	const counts: RepairCounts = { checked: 0, single: 0, split: 0, rewritten: 0, retired: 0, queued: 0, deferred: 0 }
	while (!signal.aborted) {
		// read the next page of claims
		const rows = await loadTopicMemoriesToRepair(afterId, onlyUnnamed, selectedIds, scope)
		if (!rows.length) {
			break
		}
		// advance the cursor and prepare the model input
		afterId = rows.at(-1)?.id
		const input = { litellmApiKey, signal: AbortSignal.any([signal, AbortSignal.timeout(REPAIR_CALL_TIMEOUT_MS)]) }
		const verdicts = audited
			? []
			: await inspectTopicMemoryClaims({ ...input, claims: rows, extractFields: true, subjects }).catch(() => {
					// preserve cancellation on a failed audit
					signal.throwIfAborted()
					return []
				})
		// Pair verdicts before selecting the claims that actually require shared evidence.
		const candidates: RepairCandidate[] = rows.map((row, index) => {
			const verdict = audited?.[row.id]
			return { row, check: verdict ? { index, verdict } : verdicts[index] }
		})
		const page = await loadRepairPage(candidates).catch(() => {
			signal.throwIfAborted()
			return undefined
		})
		// Keep model and article work bounded and queue only claims missing required evidence.
		const outcomes = await runWithConcurrency(candidates, REPAIR_CONCURRENCY, async (candidate) => {
			try {
				const result = await repairTopicMemory(candidate, page, input, signal, subjects, scope !== undefined)
				return { result } as const
			} catch (error) {
				// return the failure for the page to handle
				return { error } as const
			}
		})

		// wait for the whole page before propagating a provider failure
		for (const outcome of outcomes) {
			if ("error" in outcome) {
				throw outcome.error
			}
			// add the completed repair to its outcome count
			counts.checked += 1
			counts[outcome.result] += 1
		}
		onPage?.(counts)
	}

	signal.throwIfAborted()
	return counts
}

async function repairTopicMemory(
	candidate: RepairCandidate,
	page: Awaited<ReturnType<typeof loadRepairPage>>,
	input: RepairInput,
	signal: AbortSignal,
	subjects: TopicMemorySubject[],
	recheckKeys: boolean,
): Promise<RepairOutcome> {
	// finish model calls before taking the same Topic lock as ratings and Scan writes
	const { row } = candidate
	const prepared = await prepareTopicMemoryRepair(candidate, page, input, subjects).catch((): PreparedRepair => {
		signal.throwIfAborted()
		return { kind: "queued" }
	})
	// check cancellation before locking
	signal.throwIfAborted()
	return db.transaction(async (transaction) => {
		if (
			// lock the topic and check personal sources conversion and memory freshness
			!(await lockPersonalSourcesTopic(transaction, row.topicId)) ||
			(await hasUnconvertedPersonalSources(row.topicId, transaction)) ||
			!(await isCurrentTopicMemory(transaction, row))
		) {
			return "deferred"
		}
		// store an accepted single claim
		if (prepared.kind === "single") {
			return storeSingleTopicMemory(transaction, row, prepared, subjects, recheckKeys)
		}
		if (prepared.kind === "nonclaim") {
			// queue another review when keys need checking
			if (recheckKeys) {
				return queueTopicMemoryRepair(transaction, row.id)
			}
			// archive a retired claim
			await archiveTopicMemoryOriginal(transaction, row.id)
			return "retired"
		}
		// require a complete reviewed split
		if (
			prepared.kind !== "split" ||
			!prepared.claims.length ||
			!(await isSplitReviewCurrent(transaction, row, prepared.claims, prepared.feedback))
		) {
			// queue unresolved claims
			return queueTopicMemoryRepair(transaction, row.id)
		}
		return storeSplitTopicMemories(transaction, row, prepared)
	})
}

async function storeSingleTopicMemory(
	transaction: DbTransaction,
	row: StoredTopicMemory,
	{ text, fields, embedding }: PreparedSingle,
	subjects: TopicMemorySubject[],
	recheckKeys: boolean,
): Promise<RepairOutcome> {
	// give a historical claim a match key only while it still has eligible public evidence
	const eligible = await loadTopicMemoryFindingEvidence(row.topicId, repairFindingIds(row), transaction)
	// queue repairs without eligible evidence
	if (!eligible.size) {
		return queueTopicMemoryRepair(transaction, row.id)
	}
	// prepare the canonical subject and claim values
	const person = toCanonicalTopicMemoryPerson(row.person, subjects)
	const subject = fields && (recheckKeys || !row.subject) ? toTopicMemorySubject(fields.subject, person) : row.subject
	const value = recheckKeys ? (fields?.value ?? row.value) : (row.value ?? fields?.value)
	const claimType = recheckKeys ? (fields?.claimType ?? row.claimType) : (row.claimType ?? fields?.claimType)
	// save the repaired memory
	const [saved] = await transaction
		.update(topicMemories)
		.set({
			text,
			factDate: toTopicMemoryFactDate(text, row.factDate),
			subject,
			person,
			personMatchKey: toTopicMemoryPersonMatchKey(person),
			claimType,
			value: value ? normalizeTopicMemoryValue(value) : value,
			embedding,
			embeddingModel: TOPIC_MEMORY_EMBEDDING_MODEL,
			isAtomic: true,
			needsReview: false,
			reviewMatchId: null,
			updatedAt: new Date(),
		})
		.where(eq(topicMemories.id, row.id))
		.returning({ embedding: topicMemories.embedding, factDate: topicMemories.factDate })
	if (recheckKeys && fields && claimType && value && saved) {
		// republish the checked claim through the exact matcher without inserting a second original
		await applyTopicMemoryWrite(transaction, {
			topicId: row.topicId,
			scanId: row.lastSeenScanId,
			startedAt: row.lastSeenAt,
			firstScan: { id: row.firstScanId, startedAt: row.firstSeenAt },
			now: new Date(),
			existingRowId: row.id,
			write: {
				operation: "add",
				text,
				factDate: saved.factDate,
				person,
				subject: fields.subject,
				claimType,
				value,
				kind: row.kind,
				importance: row.importance,
				findingIds: [...eligible.keys()],
				embedding: saved.embedding,
			},
		})
	}
	return "single"
}

// use the same committed row whose text and sources were sent for review
async function isCurrentTopicMemory(transaction: DbTransaction, row: StoredTopicMemory): Promise<boolean> {
	const [current] = await transaction
		.select({
			updatedAt: topicMemories.updatedAt,
			text: topicMemories.text,
			factDate: topicMemories.factDate,
			findingIds: topicMemories.findingIds,
		})
		.from(topicMemories)
		.where(
			and(eq(topicMemories.id, row.id), eq(topicMemories.topicId, row.topicId), eq(topicMemories.status, row.status)),
		)
	return Boolean(
		current &&
			current.updatedAt.getTime() === row.updatedAt.getTime() &&
			current.text === row.text &&
			current.factDate === row.factDate &&
			JSON.stringify(current.findingIds) === JSON.stringify(row.findingIds),
	)
}

// source visibility and rater edits can change while a split is being reviewed
async function isSplitReviewCurrent(
	transaction: DbTransaction,
	row: StoredTopicMemory,
	claims: Claim[],
	feedback: Feedback[],
): Promise<boolean> {
	const ids = [...new Set(claims.flatMap(({ findingIds }) => findingIds))]
	const eligible = await loadTopicMemoryFindingEvidence(row.topicId, ids, transaction)
	return (
		ids.every((id) => eligible.has(id)) &&
		JSON.stringify(await loadFeedback(row.id, transaction)) === JSON.stringify(feedback)
	)
}

async function storeSplitTopicMemories(
	transaction: DbTransaction,
	row: StoredTopicMemory,
	prepared: PreparedSplit,
): Promise<RepairOutcome> {
	// keep the original queued even if any child or its feedback has to roll back
	await queueTopicMemoryRepair(transaction, row.id)
	try {
		// attempt the queued update
		return await transaction.transaction((splitTransaction) => writeTopicMemorySplit(splitTransaction, row, prepared))
	} catch (error) {
		if (error instanceof RejectedTopicMemorySplitError) {
			// keep a rejected repair queued
			return "queued"
		}
		throw error
	}
}

async function writeTopicMemorySplit(
	transaction: DbTransaction,
	row: StoredTopicMemory,
	{ claims, embeddings, feedback, minimumClaims }: PreparedSplit,
): Promise<RepairOutcome> {
	// reuse matching and rejection checks before applying each claim's ratings
	const now = new Date()
	const stored = new Set<string>()
	for (const [index, claim] of claims.entries()) {
		const { feedbackIndexes: _feedbackIndexes, ...fields } = claim
		const id = await applyTopicMemoryWrite(transaction, {
			topicId: row.topicId,
			scanId: row.lastSeenScanId,
			startedAt: row.lastSeenAt,
			now,
			firstScan: { id: row.firstScanId, startedAt: row.firstSeenAt },
			write: {
				...fields,
				operation: "add",
				kind: row.kind,
				importance: row.importance,
				embedding: embeddings[index] as number[],
			},
		})
		// require a stored claim id
		if (!id) {
			throw new RejectedTopicMemorySplitError()
		}
		stored.add(id)
		// find the voters associated with this claim
		const userIds = feedback
			.filter((_, feedbackIndex) => isFeedbackForClaim(feedbackIndex, claims, index))
			.map(({ userId }) => userId)
		if (userIds.length) {
			// copy the matching feedback
			await copyTopicMemoryFeedback(transaction, { targetId: id, sourceIds: [row.id], userIds })
		}
	}
	// two rewrites that reach the same survivor do not finish a compound repair
	const [firstStoredId] = stored
	if (!firstStoredId || stored.size < minimumClaims) {
		throw new RejectedTopicMemorySplitError()
	}
	await archiveTopicMemoryOriginal(transaction, row.id, firstStoredId)
	await limitActiveTopicMemories(transaction, row.topicId, now)
	return stored.size > 1 ? "split" : "rewritten"
}

class RejectedTopicMemorySplitError extends Error {}

async function queueTopicMemoryRepair(transaction: DbTransaction, id: string): Promise<"queued"> {
	await transaction
		.update(topicMemories)
		.set({ needsReview: true, reviewMatchId: null })
		.where(eq(topicMemories.id, id))
	return "queued"
}

async function archiveTopicMemoryOriginal(
	transaction: DbTransaction,
	id: string,
	replacedById?: string,
): Promise<void> {
	await transaction
		.update(topicMemories)
		.set({ status: "outdated", isAtomic: false, needsReview: false, reviewMatchId: null, replacedById })
		.where(eq(topicMemories.id, id))
}

function loadFeedback(id: string, handle: DbHandle = db): Promise<Feedback[]> {
	return handle
		.select()
		.from(topicMemoryFeedback)
		.where(eq(topicMemoryFeedback.topicMemoryId, id))
		.orderBy(topicMemoryFeedback.userId)
}

// an unassigned note or vote applies to every surviving claim
function isFeedbackForClaim(index: number, claims: Claim[], claimIndex: number): boolean {
	return (
		claims[claimIndex]?.feedbackIndexes.includes(index) === true ||
		!claims.some(({ feedbackIndexes }) => feedbackIndexes.includes(index))
	)
}
