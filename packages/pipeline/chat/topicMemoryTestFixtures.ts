import type { SelectedTopicMemory } from "@carlnotes/db/topicMemorySelection"

/**
 * Builds one dated Topic Memory and its supporting Finding.
 */
export function toTestTopicMemory(
	topicMemoryId: string,
	topicMemoryText: string,
	questionSimilarity = 0,
): SelectedTopicMemory {
	const lastObservationDate = new Date("2026-11-18Z")
	return {
		id: topicMemoryId,
		text: topicMemoryText,
		subject: null,
		value: null,
		claimType: null,
		embeddingModel: "old",
		embedding: [],
		factDate: "2025-02",
		status: "active",
		importance: 1,
		isSaved: false,
		isDisputed: false,
		firstSeenAt: new Date("2026-10-02Z"),
		lastSeenAt: lastObservationDate,
		updatedAt: lastObservationDate,
		replacedById: null,
		similarities: [questionSimilarity],
		citations: [
			{ findingId: topicMemoryId, title: topicMemoryText, snippet: "", url: `https://e.test/${topicMemoryId}` },
		],
	}
}
