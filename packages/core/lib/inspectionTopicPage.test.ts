import { describe, expect, test } from "bun:test"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_LOG_TITLE, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import { toInspectionBinderCopy, toScanHistoryCounts, toTopicMemoriesTitle } from "../components/TopicMemoriesDialog"
import {
	inspectionReadReason,
	toClipboardWorkspaces,
	toInspectionReadLabel,
	toRepositoryLineParts,
	toWorkspaceUrl,
} from "./inspectionRepositoryLine"
import {
	DEFAULT_FINDING_STATUS_FILTERS,
	isInspectionTopicSlug,
	OPEN_FINDING_STATUS_FILTERS,
	toEmptyFilterLine,
	toFilterStatuses,
	toInspectionFindingActions,
	toInspectionFindingCodeLabel,
	toInspectionFindingCountsLine,
	toInspectionFindingLocation,
	toInspectionFindingMetadataTexts,
	toInspectionFindingStatusFiltersLabel,
	toInspectionPopupMetadata,
	toToggledInspectionFindingStatusFilters,
	toTopicNotesEmptyText,
} from "./inspectionTopicPage"

test("the Inspection log omits the first-inspection explanation and keeps other read reasons", () => {
	// The first entry needs only the mode. A later change of scope still needs context.
	expect(toInspectionReadLabel({ readMode: "full", readReasons: ["owner", "incomplete"] })).toBe("Partial read")
	expect(toInspectionReadLabel({ readMode: "full", readReasons: ["first"] })).toBe("Full read")
	expect(toInspectionReadLabel({ readMode: "full", readReasons: ["selection"] })).toBe(
		"Full read · The selected workspaces changed.",
	)
	expect(toInspectionReadLabel({ readMode: "full", readReasons: ["rules", "age"] })).toBe(
		"Full read · The rules for this inspection changed.",
	)
})

test("each reason for a full read that can follow a takeover has its own text", () => {
	expect(["rules", "age", "change", "baseline"].map((readReason) => inspectionReadReason([readReason]))).toEqual([
		"The rules for this inspection changed.",
		"The last full read was at least 90 days ago.",
		"More than 30% of the selection changed.",
		"Carl couldn’t verify the last inspection against this commit.",
	])
})

// a finding's location fields, the rest left out because the location reads none of them
const FINDING_LOCATION = { filePath: "src/orders.ts", startLine: 12, endLine: 30 } as InspectionFinding

describe("inspection topic page", () => {
	test("a slug that ends with an inspection kind, then inspection or not, reads as an inspection Topic's", () => {
		expect(isInspectionTopicSlug("doubleoevan-inifinichat-performance")).toBe(true)
		expect(isInspectionTopicSlug("doubleoevan-inifinichat-performance-inspection")).toBe(true)
		expect(isInspectionTopicSlug("espresso-roasting")).toBe(false)
		expect(isInspectionTopicSlug(undefined)).toBe(false)
	})

	test("an empty notes section calls an inspection Topic an inspection, and every other Topic a topic", () => {
		expect(toTopicNotesEmptyText({ inspectionKind: "performance" })).toBe("No notes on this inspection yet.")
		expect(toTopicNotesEmptyText({ topicKind: "releases" })).toBe("No notes on this topic yet.")
	})

	test("the Clipboard counts the picked workspaces of the repository's, and the whole repository picks them all", () => {
		// a pick of two out of five, and the whole repository, which picks all five
		expect(toClipboardWorkspaces({ modulePaths: ["apps/web", "apps/api"], moduleCount: 5 })).toEqual({
			label: "Workspaces · 2 of 5",
			paths: ["apps/web", "apps/api"],
		})
		expect(toClipboardWorkspaces({ modulePaths: null, moduleCount: 5 })).toEqual({
			label: "Workspaces · 5 of 5",
			paths: [],
		})

		// no count written yet leaves the total out, and an older api or no repository shows no section
		expect(toClipboardWorkspaces({ modulePaths: ["apps/web"], moduleCount: null })).toEqual({
			label: "Workspaces · 1",
			paths: ["apps/web"],
		})
		expect(toClipboardWorkspaces({ modulePaths: null })).toEqual({ label: "Workspaces", paths: [] })
		expect(toClipboardWorkspaces({ modulePaths: undefined })).toBeNull()
		expect(toClipboardWorkspaces(null)).toBeNull()
	})

	test("the repository line links the repository and the commit at 7 characters with its subject", () => {
		const repositoryLine = {
			githubOwner: "carl",
			githubName: "notes",
			inspectionStatus: null,
			pauseReason: null,
			failureReason: null,
		}
		const commit = { commitSha: "abc1234def", commitSubject: "Cache the feed reads" }
		expect(toRepositoryLineParts({ ...repositoryLine, ...commit })).toEqual({
			repositoryName: "carl/notes",
			repositoryUrl: "https://github.com/carl/notes",
			treeUrl: "https://github.com/carl/notes/tree/abc1234def",
			commit: {
				label: "abc1234",
				url: "https://github.com/carl/notes/commit/abc1234def",
				subject: "Cache the feed reads",
			},
		})

		// an older api's commit has no subject, and no commit shows none
		expect(toRepositoryLineParts({ ...repositoryLine, commitSha: "abc1234def" }).commit?.subject).toBeNull()
		expect(toRepositoryLineParts({ ...repositoryLine, commitSha: null }).commit).toBeNull()

		// before a commit is pinned the files open at the default branch, and each workspace opens its folder there
		const { treeUrl } = toRepositoryLineParts({ ...repositoryLine, commitSha: null })
		expect(treeUrl).toBe("https://github.com/carl/notes/tree/HEAD")
		expect(toWorkspaceUrl(treeUrl, "apps/web")).toBe("https://github.com/carl/notes/tree/HEAD/apps/web")
		expect(toWorkspaceUrl(treeUrl, ".")).toBe(treeUrl)
		expect(toWorkspaceUrl(treeUrl, "apps/web #1")).toBe(`${treeUrl}/apps/web%20%231`)
	})

	test("each status offers the actions its reader may take", () => {
		const canDoAll = { canReadFixPrompts: true, canUpdateInspectionFindings: true }
		expect(toInspectionFindingActions({ status: "open", ...canDoAll })).toEqual(["fixPrompt", "markFixed", "dismiss"])
		expect(
			toInspectionFindingActions({ status: "reopened", canReadFixPrompts: true, canUpdateInspectionFindings: false }),
		).toEqual(["fixPrompt"])
		expect(toInspectionFindingActions({ status: "dismissed", ...canDoAll })).toEqual(["restore"])
		expect(toInspectionFindingActions({ status: "fixedUnverified", ...canDoAll })).toEqual(["restore"])
		expect(toInspectionFindingActions({ status: "fixed", ...canDoAll })).toEqual([])
		expect(
			toInspectionFindingActions({ status: "dismissed", canReadFixPrompts: true, canUpdateInspectionFindings: false }),
		).toEqual([])
	})

	test("the open filter reads open and reopened findings, and every filter checked reads every status", () => {
		expect(toFilterStatuses(["actionable"])).toEqual(["open", "reopened"])
		expect(toFilterStatuses(["actionable", "dismissed"])).toEqual(["open", "reopened", "dismissed"])
		expect(toFilterStatuses(["actionable", "fixedUnverified", "fixed", "dismissed"])).toBeUndefined()
	})

	test("the list starts with every filter checked, and a subject row opens it on the open filter", () => {
		expect(toInspectionFindingStatusFiltersLabel(DEFAULT_FINDING_STATUS_FILTERS)).toBe("All")
		expect(toFilterStatuses(DEFAULT_FINDING_STATUS_FILTERS)).toBeUndefined()
		expect(toFilterStatuses(OPEN_FINDING_STATUS_FILTERS)).toEqual(["open", "reopened"])
	})

	test("a toggle keeps the menu's order, and unchecking the last filter checks them all", () => {
		expect(toToggledInspectionFindingStatusFilters(["dismissed"], "actionable")).toEqual(["actionable", "dismissed"])
		expect(toToggledInspectionFindingStatusFilters(["actionable", "dismissed"], "actionable")).toEqual(["dismissed"])
		expect(toToggledInspectionFindingStatusFilters(["fixed"], "fixed")).toEqual([
			"actionable",
			"fixedUnverified",
			"fixed",
			"dismissed",
		])
	})

	test("the menu's button names the checked filters, or All, and the empty line follows them", () => {
		expect(toInspectionFindingStatusFiltersLabel(["actionable", "fixed"])).toBe("Open, Fix verified")
		expect(toInspectionFindingStatusFiltersLabel(["actionable", "fixedUnverified", "fixed", "dismissed"])).toBe("All")
		expect(toEmptyFilterLine(["dismissed"])).toBe("No dismissed issues.")
		expect(toEmptyFilterLine(["actionable", "fixed"])).toBe("No issues with these statuses.")
		expect(toEmptyFilterLine(["actionable", "fixedUnverified", "fixed", "dismissed"])).toBe("None yet.")
	})

	test("a location names one line or a range", () => {
		expect(toInspectionFindingLocation(FINDING_LOCATION)).toBe("src/orders.ts, lines 12 to 30")
		expect(toInspectionFindingLocation({ ...FINDING_LOCATION, endLine: 12 })).toBe("src/orders.ts, line 12")
	})

	test("the code link reads the symbol, or the file and its lines for top-level code", () => {
		expect(
			toInspectionFindingCodeLabel({ ...FINDING_LOCATION, symbolName: "OrderService.listOrders", focusLine: 20 }),
		).toBe("OrderService.listOrders")
		expect(
			toInspectionFindingCodeLabel({ ...FINDING_LOCATION, symbolName: "<module>", endLine: 20, focusLine: 15 }),
		).toBe("src/orders.ts, lines 12 to 20")
	})

	test("only nonzero counts appear, in inspection order", () => {
		expect(toInspectionFindingCountsLine({ newCount: 11, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 })).toBe(
			"11 new",
		)
		expect(toInspectionFindingCountsLine({ newCount: 0, fixedCount: 0, stillOpenCount: 5, reopenedCount: 1 })).toBe(
			"5 still open · 1 reopened",
		)
		expect(
			toInspectionFindingCountsLine({ newCount: 0, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 }),
		).toBeUndefined()
		expect(toInspectionFindingCountsLine({ newCount: 2, fixedCount: 1, stillOpenCount: 5, reopenedCount: 0 })).toBe(
			"2 new · 1 fixed · 5 still open",
		)
	})
})

test("the popup places the issue type after impact for older and current inspection reads", () => {
	// The saved subject can be more specific than a finding type’s default.
	const issue = {
		status: "open",
		isNew: true,
		isNotInspected: false,
		impact: "medium",
		findingType: "nPlusOneQuery",
	} as const
	expect(toInspectionPopupMetadata({ ...issue, status: "fixed", proofTest: { coverage: "all" } })).toContain(
		"Proof test covers every case",
	)
	expect(toInspectionPopupMetadata(issue)).toEqual(["Open", "New", "Medium", "Database queries"])
	expect(toInspectionPopupMetadata({ ...issue, subject: "frontendRenderingAndBundle" }).at(-1)).toBe(
		"Frontend rendering and bundle",
	)
	expect(toInspectionPopupMetadata({ ...issue, findingType: "duplicateLogic" }).at(-1)).toBe("Duplication")
	expect(toInspectionPopupMetadata({ ...issue, relatedSubjects: ["memoryAndAllocation"] }).at(-1)).toBe(
		"Related to Memory and allocation",
	)
	expect(toInspectionPopupMetadata({ ...issue, findingType: "unknown" })).toEqual(["Open", "New", "Medium"])
})

test("the Inspection log title, incomplete checks and Binder entries have distinct copy", () => {
	expect(INSPECTION_LOG_TITLE).toBe("Inspection log")
	expect(inspectionGapLabels.reader).toBe("Files Carl could not read")
	expect(inspectionGapLabels.subject).toBe("Areas Carl didn't finish")
	expect(inspectionGapLabels.static).toBe("Static checks did not finish")
	// Keep Binder entries distinct from the customer-facing log title.
	expect(toInspectionBinderCopy(false).topicMemoryName).toBe("inspection note")
	expect(toInspectionBinderCopy(true).topicMemoriesName).toBe("inspection notes")
})

test("shared row and popup mark only fixed issues with full credit", () => {
	const fixed = { status: "fixed" as const, isNew: false, isUnverified: false, isNotInspected: false }
	const all = { coverage: "all" as const }
	expect(toInspectionFindingMetadataTexts({ ...fixed, proofTest: all })).toContain("Proof test covers every case")
	expect(toInspectionFindingMetadataTexts({ ...fixed, status: "open", proofTest: all })).not.toContain(
		"Proof test covers every case",
	)
	// Leave partial and unjudged states silent.
	for (const proofTest of [
		{ coverage: "none" as const },
		{ coverage: "some" as const, missingCaseIndexes: [1] },
		undefined,
	]) {
		expect(toInspectionFindingMetadataTexts({ ...fixed, proofTest })).toEqual(toInspectionFindingMetadataTexts(fixed))
	}
})

test("a Skill counts its Notebook in updates and notes", () => {
	// Keep singular, plural and empty Notebook copy in sync with the visible counts.
	const { journalCopy } = TOPIC_KIND_DEFINITIONS.skill
	expect(journalCopy.pagesLabel).toBe("Release notes pages")
	expect(journalCopy.titleIcon).toBe("💻")
	expect(toTopicMemoriesTitle(1, journalCopy)).toBe("1 Release note")
	expect(toTopicMemoriesTitle(2, journalCopy)).toBe("2 Release notes")
	expect(journalCopy.emptyJournalText).toContain("No release notes yet")

	// Shorten the Checkpoints count and keep the full wording in the Notebook.
	expect(journalCopy.ratedTopicMemoryName).toBe("release note")
	expect(toScanHistoryCounts(0, 2, journalCopy)).toBe("0 updates · 2 notes")
	expect(toScanHistoryCounts(0, 0, journalCopy)).toBe("0 updates · 0 notes")
	expect(toScanHistoryCounts(1, 1, journalCopy)).toBe("1 update · 1 note")
	expect(toScanHistoryCounts(2, 1, journalCopy)).toBe("2 updates · 1 note")
	expect(toScanHistoryCounts(1, 2, journalCopy)).toBe("1 update · 2 notes")
})

test("an ordinary Topic counts its Journal in entries and takeaways", () => {
	// Keep the ordinary Journal count, wording and emoji intact.
	const { journalCopy } = TOPIC_KIND_DEFINITIONS.topic
	expect(journalCopy.titleIcon).toBeUndefined()
	expect(toScanHistoryCounts(0, 0, journalCopy)).toBe("0 entries · 0 takeaways")
	expect(toTopicMemoriesTitle(2, journalCopy)).toBe("2 Topic Takeaways 🧠")
})
