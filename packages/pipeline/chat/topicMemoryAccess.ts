import { canReadTopicMemories, type TopicMemoryScope } from "@carlnotes/db/topicMemorySelection"
import { readTopicMemories, type TopicMemoryMatch } from "../selectTopicMemories"

export const TOPIC_ACCESS_CHECK_INTERVAL_MS = 250

type TopicMemoryAccess = {
	signal: AbortSignal
	checkTopicMemoryAccess: (canReuseGrant?: boolean) => Promise<boolean>
	revokeTopicMemoryAccess: () => void
}

/**
 * Stops a Chat Turn on the first denial, including when another check finishes later.
 */
export function watchTopicMemoryAccess(
	topicMemoryScope: TopicMemoryScope,
	deliveredTopicMemories: Map<string, TopicMemoryMatch>,
	chatTurnSignal?: AbortSignal,
): TopicMemoryAccess {
	let isAccessDenied = false
	let lastTopicAccessCheckMs = -Infinity
	const topicMemoryAbortController = new AbortController()
	// make denial sticky even when two asynchronous checks overlap
	async function checkTopicMemoryAccess(canReuseGrant = false): Promise<boolean> {
		if (isAccessDenied || chatTurnSignal?.aborted) {
			return false
		}
		if (canReuseGrant && performance.now() - lastTopicAccessCheckMs < TOPIC_ACCESS_CHECK_INTERVAL_MS) {
			return true
		}
		// fail closed if a delivered claim cannot be revalidated
		const hasTopicMemoryAccess = await canReadDeliveredTopicMemories(topicMemoryScope, deliveredTopicMemories).catch(
			() => false,
		)
		if (!hasTopicMemoryAccess) {
			revokeTopicMemoryAccess()
		}
		lastTopicAccessCheckMs = performance.now()
		return !isAccessDenied && !chatTurnSignal?.aborted
	}

	function revokeTopicMemoryAccess(): void {
		isAccessDenied = true
		topicMemoryAbortController.abort()
	}
	// share one cancellation signal with the writer and query embeddings
	const topicMemorySignal = chatTurnSignal
		? AbortSignal.any([topicMemoryAbortController.signal, chatTurnSignal])
		: topicMemoryAbortController.signal
	return { signal: topicMemorySignal, checkTopicMemoryAccess, revokeTopicMemoryAccess }
}
// recheck the visible version, supporting links and activation on every boundary
async function canReadDeliveredTopicMemories(
	topicMemoryScope: TopicMemoryScope,
	deliveredTopicMemories: Map<string, TopicMemoryMatch>,
): Promise<boolean> {
	if (!deliveredTopicMemories.size) {
		return canReadTopicMemories(topicMemoryScope)
	}
	const uniqueDeliveredTopicMemories = [...new Set(deliveredTopicMemories.values())]
	const liveTopicMemories = await readTopicMemories({
		...topicMemoryScope,
		embeddings: [],
		shouldIncludeReplacedTopicMemories: true,
		deliveredTopicMemoryGroups: deliveredTopicMemories,
		topicMemoryIds: [
			...new Set(
				uniqueDeliveredTopicMemories.flatMap((topicMemory) => [
					...topicMemory.groupTopicMemoryIds,
					...(topicMemory.revisionTopicMemoryIds ?? []),
				]),
			),
		],
	})
	if (liveTopicMemories.status !== "ready") {
		return false
	}
	// require the same claim and source for the entire turn
	return uniqueDeliveredTopicMemories.every((topicMemory) =>
		liveTopicMemories.topicMemoryGroups.some(
			(liveTopicMemory) =>
				liveTopicMemory.id === topicMemory.id &&
				liveTopicMemory.text === topicMemory.text &&
				liveTopicMemory.status === topicMemory.status &&
				// verify the event date and both observation dates
				liveTopicMemory.factDate === topicMemory.factDate &&
				liveTopicMemory.firstSeenAt.getTime() === topicMemory.firstSeenAt.getTime() &&
				liveTopicMemory.lastSeenAt.getTime() === topicMemory.lastSeenAt.getTime() &&
				liveTopicMemory.updatedAt.getTime() === topicMemory.updatedAt.getTime() &&
				// reject a lost citation or qualification
				liveTopicMemory.citation.findingId === topicMemory.citation.findingId &&
				liveTopicMemory.citation.url === topicMemory.citation.url &&
				liveTopicMemory.isDisputed === topicMemory.isDisputed &&
				liveTopicMemory.isSaved === topicMemory.isSaved &&
				liveTopicMemory.replacement?.id === topicMemory.replacement?.id,
		),
	)
}
