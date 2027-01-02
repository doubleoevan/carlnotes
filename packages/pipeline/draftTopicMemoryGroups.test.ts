import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { draftTopicMemoryGroups } from "./draftTopicMemoryGroups"
import * as drafts from "./topicMemoryDrafts"
import type { TopicMemoryReviewProgress } from "./topicMemoryReviewProgress"

afterEach(() => {
	mock.restore()
})

test("a failed second batch resumes only the missing group, including empty extractions", async () => {
	// Keep eight unrelated Findings in separate groups.
	const input = {
		topicId: "coffee",
		scanId: "scan",
		scanStartedAt: new Date(),
		subjects: [],
		litellmApiKey: undefined,
		signal: new AbortController().signal,
	}
	const findings = Array.from({ length: 8 }, (_, index) => ({
		id: String(index),
		title: null,
		snippet: null,
		description: "Coffee",
		rating: null,
		relevanceScore: 1,
		embedding: Array.from({ length: 8 }, (_, position) => Number(index === position)),
	}))
	// Reload the last completed save as a new attempt would.
	let saved = ""
	const progress: TopicMemoryReviewProgress = {
		verdicts: {},
		splits: {},
		save: async () => {
			saved = JSON.stringify(progress)
		},
	}
	const extract = spyOn(drafts, "draftTopicMemoriesFromFindings").mockImplementation(async ({ relatedFindings }) => {
		if (relatedFindings[0]?.id === "5") {
			throw new Error("interrupted")
		}
		return []
	})
	// Wait for successful siblings before exposing the failure.
	await expect(draftTopicMemoryGroups(findings, input, progress)).rejects.toThrow("interrupted")
	expect(extract).toHaveBeenCalledTimes(8)

	// Retain the first four results and the successful siblings of the failed call.
	extract.mockClear()
	extract.mockResolvedValue([])
	await draftTopicMemoryGroups(findings, input, { ...JSON.parse(saved), save: progress.save })
	expect(extract).toHaveBeenCalledTimes(1)
	expect(extract.mock.calls[0]?.[0].relatedFindings[0]?.id).toBe("5")
})
