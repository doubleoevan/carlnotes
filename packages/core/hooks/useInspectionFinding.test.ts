// a chapter list's read of its findings puts each in its own read, and keeps a finding written since the read started
import { expect, test } from "bun:test"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import { QueryClient } from "@tanstack/react-query"
import { keepChapterInspectionFindings } from "./useInspectionFinding"
import { toInspectionFindingQueryKey } from "./useInspectionFindingActions"

// a finding with the id and status given, and every other field left out
function toTestInspectionFinding(id: string, status: string): InspectionFinding {
	return { id, status } as unknown as InspectionFinding
}

test("a chapter read keeps a finding marked fixed after it started and fills the rest", () => {
	// a cache whose first finding was marked fixed after the read started
	const queryClient = new QueryClient()
	const readStartedAt = Date.now() - 1_000
	queryClient.setQueryData(
		toInspectionFindingQueryKey("topic-1", "finding-1"),
		toTestInspectionFinding("finding-1", "fixed"),
	)

	// the read returns the first finding's old status and leaves the third unseen
	keepChapterInspectionFindings({
		queryClient,
		topicId: "topic-1",
		inspectionFindingIds: ["finding-1", "finding-2", "finding-3"],
		chapterInspectionFindings: [
			toTestInspectionFinding("finding-1", "open"),
			toTestInspectionFinding("finding-2", "open"),
		],
		readStartedAt,
	})

	// the fixed finding stays, the second is filled, and the unseen one is null
	expect(queryClient.getQueryData(toInspectionFindingQueryKey("topic-1", "finding-1"))).toMatchObject({
		status: "fixed",
	})
	expect(queryClient.getQueryData(toInspectionFindingQueryKey("topic-1", "finding-2"))).toMatchObject({
		status: "open",
	})
	expect(queryClient.getQueryData(toInspectionFindingQueryKey("topic-1", "finding-3"))).toBeNull()
})
