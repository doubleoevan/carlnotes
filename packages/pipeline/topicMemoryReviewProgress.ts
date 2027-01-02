// Keep draft order and the completed decisions together under the Scan's update lease.
import { toChunks } from "@carlnotes/contracts/arrays"
import { TOPIC_MEMORY_FACT_FORMAT_VERSION } from "@carlnotes/contracts/topicMemoryWork"
import { db } from "@carlnotes/db"
import { topicMemoryReviews } from "@carlnotes/db/schema/topicMemories"
import { FALLBACK_PROMPT_TEMPLATES } from "@carlnotes/models/prompts/fetch"
import { and, eq, sql } from "drizzle-orm"
import type { CheckedClaim, CheckedProposal, TopicMemoryClaimCounts } from "./topicMemoryClaimReview"
import type { TopicMemoryDraft } from "./topicMemoryDrafts"
import type { TopicMemoryReconciliation } from "./topicMemoryReconciliation"

type ReviewResults = {
	groups?: Partial<Record<string, TopicMemoryDraft[]>>
	premiumAttempts?: number
	drafts?: TopicMemoryDraft[]
	checked?: { candidates: (TopicMemoryDraft & { embedding: number[] })[]; counts: TopicMemoryClaimCounts }
	matches?: Partial<Record<number, { inputHash: string; operations: TopicMemoryReconciliation[] }>>
	verdicts: Partial<Record<number, CheckedClaim[]>>
	splits: Partial<Record<number, CheckedProposal>>
}

export type TopicMemoryReviewProgress = ReviewResults & { save: () => Promise<void> }

/** Ignore saved decisions if the inputs, claim format or review instructions have changed. */
export async function loadTopicMemoryReviewProgress(
	scanId: string,
	topicId: string,
	inputs: unknown,
): Promise<TopicMemoryReviewProgress> {
	const version = [
		"topic-memory-review-v1",
		TOPIC_MEMORY_FACT_FORMAT_VERSION,
		FALLBACK_PROMPT_TEMPLATES["propose-topic-memories"],
	]
	const inputHash = new Bun.CryptoHasher("sha256").update(JSON.stringify([version, inputs])).digest("hex")
	const [saved] = await db
		.select({ progress: topicMemoryReviews.progress })
		.from(topicMemoryReviews)
		.where(
			and(
				eq(topicMemoryReviews.scanId, scanId),
				eq(topicMemoryReviews.topicId, topicId),
				eq(topicMemoryReviews.inputHash, inputHash),
			),
		)
	// Store only completed private results. Leave keys, billing details and request objects out.
	const results: ReviewResults = (saved?.progress as ReviewResults) ?? { verdicts: {}, splits: {} }
	const progress: TopicMemoryReviewProgress = {
		...results,
		async save() {
			const { groups, premiumAttempts, drafts, verdicts, splits, checked, matches } = progress
			const row = {
				scanId,
				topicId,
				inputHash,
				progress: { groups, premiumAttempts, drafts, verdicts, splits, checked, matches },
			}
			await db
				.insert(topicMemoryReviews)
				.values(row)
				.onConflictDoUpdate({ target: topicMemoryReviews.scanId, set: { inputHash, progress: sql`excluded.progress` } })
		},
	}
	return progress
}
export const CLAIM_REVIEW_CONCURRENCY = 4
type BatchProgress<Result> = {
	results: Partial<Record<number, Result>>
	save: () => Promise<void>
	complete: (result: Result, index: number) => boolean
}
// review the inputs a few at a time, in order, and return the results of the batches that canStart let begin
export async function reviewInBatches<Input, Result>(
	inputs: Input[],
	canStart: () => boolean,
	review: (input: Input) => Promise<Result>,
	progress?: BatchProgress<Result>,
): Promise<Result[]> {
	// let in-flight calls settle before releasing the Scan's budget or retrying it
	const results: Result[] = []
	for (const batch of toChunks(inputs, CLAIM_REVIEW_CONCURRENCY)) {
		// start no batch once the caller says to stop
		if (!canStart()) {
			break
		}
		// Resume by position within the saved draft sequence.
		const start = results.length
		const settled = await Promise.allSettled(
			batch.map(async (item, index) => progress?.results[start + index] ?? review(item)),
		)
		if (progress) {
			await saveCompletedReviews(settled, start, progress)
		}
		for (const result of settled) {
			if (result.status === "rejected") {
				throw result.reason
			}
			// keep each result in its input's order
			results.push(result.value)
		}
	}
	return results
}

// Flush all completed siblings before surfacing the first error, including a failure at position zero.
async function saveCompletedReviews<Result>(
	settled: PromiseSettledResult<Result>[],
	start: number,
	progress: BatchProgress<Result>,
) {
	// Collect the new results before writing one encrypted row.
	let changed = false
	for (const [offset, result] of settled.entries()) {
		const index = start + offset
		if (
			result.status === "fulfilled" &&
			progress.results[index] === undefined &&
			progress.complete(result.value, index)
		) {
			// Keep the original index even when a sibling failed.
			progress.results[index] = result.value
			changed = true
		}
	}
	// Avoid writes when every result was already present.
	if (changed) {
		await progress.save()
	}
}
