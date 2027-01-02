// Save paid extractions by Finding group so a failed sibling cannot discard the batch.
import { toChunks } from "@carlnotes/contracts/arrays"
import {
	draftTopicMemoriesFromFindings,
	type EmbeddedTopicMemoryFinding,
	type TopicMemoryDraft,
} from "./topicMemoryDrafts"
import { groupSimilarFindings } from "./topicMemoryOperations"
import type { TopicMemoryReviewProgress } from "./topicMemoryReviewProgress"
import { canSpendOnTopicMemories } from "./topicMemorySpend"

const CONCURRENT_FINDING_GROUPS = 4
const MAX_PREMIUM_EXTRACTION_ATTEMPTS = 3

type DraftGroupInput = Omit<
	Parameters<typeof draftTopicMemoriesFromFindings>[0],
	"reservePremiumRetry" | "relatedFindings"
>

// Preserve group order separately from the order in which paid calls finish.
export async function draftTopicMemoryGroups(
	vectors: EmbeddedTopicMemoryFinding[],
	input: DraftGroupInput,
	progress?: TopicMemoryReviewProgress,
) {
	const findingGroups = groupSimilarFindings(vectors)
	const drafts: TopicMemoryDraft[] = []
	let premiumAttempts = progress?.premiumAttempts ?? 0
	// Count the retries that earlier attempts already used.
	const reservePremiumRetry = () => {
		if (premiumAttempts >= MAX_PREMIUM_EXTRACTION_ATTEMPTS) {
			return false
		}
		premiumAttempts++
		return true
	}

	// Serialize saves of the shared encrypted row while sibling requests run in parallel.
	let savePromise = Promise.resolve()
	async function draftGroup(relatedFindings: EmbeddedTopicMemoryFinding[]) {
		const findingIds = relatedFindings.map(({ id }) => id).sort()
		const findingGroupKey = new Bun.CryptoHasher("sha256").update(JSON.stringify(findingIds)).digest("hex")
		const savedDrafts = progress?.groups?.[findingGroupKey]
		if (savedDrafts) {
			return savedDrafts
		}

		// Keep an empty result too. Save the group's outcome before returning to the batch.
		const groupDrafts = await draftTopicMemoriesFromFindings({ ...input, relatedFindings, reservePremiumRetry })
		if (progress) {
			// Serialize writes so a late save cannot overwrite another group.
			progress.groups ??= {}
			progress.groups[findingGroupKey] = groupDrafts
			progress.premiumAttempts = premiumAttempts
			savePromise = savePromise.then(progress.save, progress.save)
			await savePromise
		}
		return groupDrafts
	}

	// Settle all started requests and their writes before releasing the Scan lease.
	for (const batch of toChunks(findingGroups, CONCURRENT_FINDING_GROUPS)) {
		input.signal.throwIfAborted()
		if (!canSpendOnTopicMemories(input.spend)) {
			break
		}
		const draftResults = await Promise.allSettled(batch.map(draftGroup))
		for (const result of draftResults) {
			// Propagate errors in the same order as the input.
			if (result.status === "rejected") {
				throw result.reason
			}
			drafts.push(...result.value)
		}
	}
	return drafts
}
