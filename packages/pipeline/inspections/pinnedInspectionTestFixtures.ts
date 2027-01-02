// the pinned Inspection that the steps of an Inspection load in their tests
import type { PinnedInspectionRow } from "./inspectionStages"

/**
 * Returns a pinned Performance Inspection of the public repository acme/shop with the given fields in place of its own.
 */
export function toPinnedInspection(changedFields: Partial<PinnedInspectionRow> = {}): PinnedInspectionRow {
	return {
		cost: "0",
		inspectionId: "inspection-1",
		topicId: "topic-1",
		topicOwnerId: "owner-1",
		billedUserId: "owner-1",
		inspectionKind: "performance",
		commitSha: "abc1234",
		modulePaths: null,
		startedAt: new Date("2026-12-01T00:00:00Z"),
		repository: { githubRepositoryId: 7, githubOwner: "acme", githubName: "shop", visibility: "public" },
		...changedFields,
	}
}
