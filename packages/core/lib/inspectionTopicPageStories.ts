// the stories' inspection Topic page: a repository line in four states, three findings in three statuses, the latest
// Inspection's counts, and a findings list state whose calls change nothing, so every story renders without the api
import {
	INSPECTION_FINDINGS_LIST_PAGE_SIZE,
	type InspectionFinding,
	type InspectionRepositoryLineData,
} from "@carlnotes/contracts/inspections"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useState } from "react"
import type { InspectionFindingsState } from "../hooks/useInspectionFindings"

// the repository line after an Inspection, with two of its five workspaces picked, and the same repository while one
// reads its code
export const INSPECTION_STORY_REPOSITORY: InspectionRepositoryLineData = {
	githubOwner: "roastery-labs",
	githubName: "bean-market",
	commitSha: "4f2a9c1d7e3b5a8f0c6d2e4b1a9f7c3e5d8b0a2c",
	inspectionStatus: "succeeded",
	pauseReason: null,
	failureReason: null,
	modulePaths: ["apps/storefront", "apps/checkout-api"],
	moduleCount: 5,
}
export const INSPECTION_STORY_RUNNING_REPOSITORY: InspectionRepositoryLineData = {
	...INSPECTION_STORY_REPOSITORY,
	inspectionStatus: "running",
}

// the fields that make a story's Topic an inspection Topic for its editor: its name, the kind, the repository line, a
// month's cost, and the counts its delete line names
export const INSPECTION_STORY_TOPIC_FIELDS = {
	name: "Bean Market Performance",
	inspectionKind: "performance",
	inspectionRepository: INSPECTION_STORY_REPOSITORY,
	monthCostDollars: 107.6,
	inspectionCounts: { inspectionFindingCount: 14, inspectionCount: 3 },
} satisfies Partial<TopicResponse>

// the repository paused because it went private or was deleted, and one whose last Inspection failed at the admin's
// recording pause, which its editors read as a plain failure
export const INSPECTION_STORY_PAUSED_REPOSITORY: InspectionRepositoryLineData = {
	...INSPECTION_STORY_REPOSITORY,
	pauseReason: "unavailable",
}
export const INSPECTION_STORY_FAILED_REPOSITORY: InspectionRepositoryLineData = {
	...INSPECTION_STORY_REPOSITORY,
	inspectionStatus: "failed",
	failureReason: "recordingPaused",
}

// one finding's fields, which each story finding changes in part
const STORY_FINDING: InspectionFinding = {
	id: "finding-1",
	findingType: "nPlusOneQuery",
	filePath: "apps/checkout-api/src/orders.ts",
	symbolName: "loadOrderTotals",
	startLine: 12,
	endLine: 30,
	focusLine: 18,
	title: "Cart totals read each product in its own query",
	mechanism: "Each order line reads its product in its own query, so a cart of 40 lines makes 41 round trips.",
	fix: "Read the cart's products in one query by id, then join them to the lines in memory.",
	impact: "high",
	status: "open",
	issueDismissalReason: null,
	note: null,
	rating: null,
	isNotInspected: false,
	isNew: true,
	lastSeenCommitSha: INSPECTION_STORY_REPOSITORY.commitSha ?? "",
	lastSeenAt: "2026-11-30T09:00:00.000Z",
	permalink: "https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/checkout-api/src/orders.ts#L12-L26",
}

// an open finding, a reopened one in a file the latest Inspection left out, and a dismissed one
const INSPECTION_STORY_FINDINGS: InspectionFinding[] = [
	STORY_FINDING,
	{
		...STORY_FINDING,
		id: "finding-2",
		findingType: "unboundedQuery",
		title: "Search loads the whole catalog before it pages",
		filePath: "apps/catalog/src/search.ts",
		symbolName: "searchBeans",
		startLine: 44,
		endLine: 44,
		focusLine: 44,
		permalink: "https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/catalog/src/search.ts#L44-L44",
		mechanism: "The search reads every matching bean before it pages them, so a broad term loads the whole catalog.",
		status: "reopened",
		isNotInspected: true,
		isNew: false,
	},
	{
		...STORY_FINDING,
		id: "finding-3",
		findingType: "synchronousIoOnHotPath",
		title: null,
		rating: "up",
		filePath: "apps/checkout-api/src/invoices.ts",
		symbolName: "renderInvoicePdf",
		startLine: 70,
		endLine: 96,
		focusLine: 80,
		permalink: "https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/checkout-api/src/invoices.ts#L73-L87",
		mechanism: "The PDF renders on the request's thread, so every checkout waits for it.",
		status: "dismissed",
		issueDismissalReason: "wontFix",
		isNew: false,
	},
]

/**
 * Returns a findings list state with the story findings, whose calls change nothing, with the fields a story sets.
 */
export function toStoryFindingsState(fields: Partial<InspectionFindingsState> = {}): InspectionFindingsState {
	return {
		filters: ["actionable", "fixedUnverified", "fixed", "dismissed"],
		pageNumber: 1,
		pageSize: INSPECTION_FINDINGS_LIST_PAGE_SIZE,
		pageCount: 3,
		findings: INSPECTION_STORY_FINDINGS,
		counts: { newCount: 1, fixedCount: 2, stillOpenCount: 0, reopenedCount: 1 },
		canReadFixPrompts: true,
		canUpdateInspectionFindings: true,
		isLoading: false,
		updatingFindingId: null,
		errorLine: null,
		// the calls change nothing
		toggleFilter: () => undefined,
		showSubject: () => undefined,
		openPage: () => undefined,
		updateFinding: async () => undefined,
		rateFinding: async () => undefined,
		...fields,
	}
}

// the more severe issue was last seen before the smaller one
const QUALITY_SORT_FINDINGS: InspectionFinding[] = [
	{
		...STORY_FINDING,
		findingType: "duplicateLogic",
		title: "Two checkout paths calculate different totals",
		mechanism: "The checkout and refund paths maintain separate discount calculations.",
		fix: "Share the discount calculation and test both paths.",
	},
	{
		...STORY_FINDING,
		id: "finding-2",
		findingType: "unnecessaryPassThroughLayer",
		title: "An extra helper forwards the order unchanged",
		mechanism: "A single caller passes its order through a helper that adds no behavior.",
		fix: "Call the order formatter directly.",
		impact: "low",
		lastSeenAt: "2026-12-01T09:00:00.000Z",
	},
]

/** Shows both Quality orders without making an API request. */
export function useQualitySortStory(): InspectionFindingsState {
	// change the order while keeping the same two issues
	const [sort, setSort] = useState<"rank" | "recent">("rank")
	return toStoryFindingsState({
		sort,
		setSort,
		findings: sort === "recent" ? [...QUALITY_SORT_FINDINGS].reverse() : QUALITY_SORT_FINDINGS,
		pageCount: 1,
		counts: null,
	})
}
