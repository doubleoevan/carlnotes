// Share feedback and public Findings across one page before checking every write under its Topic lock.
import { TOPIC_MEMORY_TEXT_LIMIT, toNamedTopicMemoryText } from "@carlnotes/contracts/topicMemories"
import { db } from "@carlnotes/db"
import {
	TOPIC_MEMORY_EMBEDDING_MODEL,
	type topicMemories,
	topicMemoryFeedback,
} from "@carlnotes/db/schema/topicMemories"
import { inArray } from "drizzle-orm"
import { FEEDBACK_PER_SPLIT, type inspectTopicMemoryClaims, splitTopicMemoryClaim } from "./topicMemoryClaimReview"
import { embedTopicMemoryClaims } from "./topicMemoryEmbeddings"
import { loadBatchFindingEvidence } from "./topicMemoryEvidence"
import { normalizeTopicMemoryValue, toTopicMemoryEmbeddingText } from "./topicMemoryOperations"
import { type TopicMemorySubject, toCanonicalTopicMemoryPerson } from "./topicMemorySubjects"

const REPAIR_FINDINGS_LIMIT = 12
export type RepairInput = { litellmApiKey: string; signal: AbortSignal }
// retain the first and last observation times
export type StoredTopicMemory = Omit<typeof topicMemories.$inferSelect, "embedding" | "createdAt"> & {
	firstSeenAt: Date
	lastSeenAt: Date
}
export type Feedback = typeof topicMemoryFeedback.$inferSelect
export type Claim = Awaited<ReturnType<typeof splitTopicMemoryClaim>>[number]

type ClaimCheck = Awaited<ReturnType<typeof inspectTopicMemoryClaims>>[number]
export type PreparedSingle = { kind: "single"; text: string; fields: ClaimCheck["fields"]; embedding?: number[] }
export type PreparedSplit = {
	// collect the replacement claims and their evidence
	kind: "split"
	claims: Claim[]
	embeddings: number[][]
	feedback: Feedback[]
	// require a minimum number of claims
	minimumClaims: number
}
export type PreparedRepair = PreparedSingle | PreparedSplit | { kind: "queued" | "nonclaim" }

export type RepairCandidate = { row: StoredTopicMemory; check: ClaimCheck | undefined }
type RepairPage = { feedback: Map<string, Feedback[]>; evidence: Awaited<ReturnType<typeof loadBatchFindingEvidence>> }

function singleClaimText(row: StoredTopicMemory, check: ClaimCheck): string | undefined {
	const text = toNamedTopicMemoryText(row.text, row.person)
	if (
		(row.isAtomic || row.needsReview) &&
		check?.verdict === "single" &&
		// require usable fields and bounded text
		(check.fields || row.subject) &&
		text &&
		text.length <= TOPIC_MEMORY_TEXT_LIMIT &&
		toTopicMemoryEmbeddingText(text)
	) {
		// Reuse the complete atomic claim without splitting it.
		return text
	}
	return undefined
}

export function repairFindingIds(row: StoredTopicMemory): string[] {
	return row.findingIds.slice(-REPAIR_FINDINGS_LIMIT)
}

export async function loadRepairPage(candidates: RepairCandidate[]): Promise<RepairPage | undefined> {
	// Leave inactive, single, rejected and unaudited claims independent of both batch reads.
	const rows = candidates.flatMap(({ row, check }) =>
		row.status === "active" && check && check.verdict !== "nonclaim" && !singleClaimText(row, check) ? [row] : [],
	)
	if (!rows.length) {
		return
	}
	const ids = rows.map((row) => row.id)
	// Preserve each sender's position for the split model's feedback indexes.
	const [feedback, evidence] = await Promise.all([
		db
			.select()
			.from(topicMemoryFeedback)
			.where(inArray(topicMemoryFeedback.topicMemoryId, ids))
			.orderBy(topicMemoryFeedback.topicMemoryId, topicMemoryFeedback.userId),
		// Obtain the matching excerpts only for the selected claims.
		loadBatchFindingEvidence(rows.map((row) => ({ topicId: row.topicId, findingIds: repairFindingIds(row) }))),
	])
	return { feedback: Map.groupBy(feedback, (row) => row.topicMemoryId), evidence }
}

export async function prepareTopicMemoryRepair(
	{ row, check }: RepairCandidate,
	page: RepairPage | undefined,
	input: RepairInput,
	subjects: TopicMemorySubject[],
): Promise<PreparedRepair> {
	// only an explicit nonclaim verdict may retire an original without a saved rewrite
	if (check?.verdict === "nonclaim") {
		return { kind: "nonclaim" }
	}
	if (!check) {
		return { kind: "queued" }
	}

	// reuse a valid claim-only embedding when the wording stays the same
	const text = singleClaimText(row, check)
	if (text) {
		// refresh the embedding when its inputs changed
		const embedding =
			text !== row.text || row.embeddingModel !== TOPIC_MEMORY_EMBEDDING_MODEL
				? (await embedTopicMemoryClaims([{ text }], input))[0]
				: undefined
		return { kind: "single", text, fields: check.fields, embedding }
	}

	// use linked public Findings to split or name facts whose subject is missing
	if (row.status !== "active" || !page) {
		return { kind: "queued" }
	}
	const evidence = await page.evidence(row.topicId, repairFindingIds(row), row.text)
	const feedback = page.feedback.get(row.id) ?? []
	const proposed = await splitTopicMemoryClaim({
		...input,
		claim: row,
		findings: [...evidence].map(([id, source]) => ({ id, ...source })),
		feedback: feedback.slice(0, FEEDBACK_PER_SPLIT),
		subjects,
		requireCompleteRewrite: true,
	})
	// require changed wording when the audit found a compound or incomplete claim
	const original = normalizeTopicMemoryValue(row.text)
	const claims =
		check?.verdict === "compound" || check?.verdict === "incomplete"
			? proposed.filter(({ text }) => normalizeTopicMemoryValue(text) !== original)
			: proposed
	// require two replacements for a compound claim and one otherwise
	const minimumClaims = check.verdict === "compound" ? 2 : 1
	if (claims.length < minimumClaims) {
		return { kind: "queued" }
	}
	// embed each accepted claim
	const embeddings = await embedTopicMemoryClaims(claims, input)
	if (embeddings.length !== claims.length) {
		// reject an incomplete embedding result
		throw new Error("A repaired topic memory is missing its embedding")
	}
	return {
		kind: "split",
		claims: claims.map((claim) => ({ ...claim, person: toCanonicalTopicMemoryPerson(claim.person, subjects) })),
		embeddings,
		feedback,
		minimumClaims,
	}
}
