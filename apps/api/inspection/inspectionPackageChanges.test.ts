import { expect, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { getReplacedReviewFingerprints, toPackageFilterCounts, toPackageIssuePage } from "./inspectionPackageChanges"

// Two actions share one symbol. The release notice has no code location or finding ID.
const packageChange: InspectionPackageChange = {
	packageName: "pages",
	installedPackageVersion: "1.0.0",
	latestStablePackageVersion: "1.2.0",
	packageVersionPublishedAt: "2026-11-01",
	declaringWorkspacePaths: ["."],
	packageCallSites: [],
	packageChangeKinds: ["New features", "Breaking changes"],
	packageChangeReason: "New paging API",
	packageChangeSummary: "Adopt paging",
	packageEvidenceUrl: "https://github.com/example/pages",
	packageChangeImpactScore: 2,
	isPackageMigrationPlanRequired: false,
	inspectionFindingId: "first",
}
const packageChanges: InspectionPackageChange[] = [
	packageChange,
	{ ...packageChange, packageChangeSummary: "Stream", packageChangeKinds: ["New features"] },
	{ ...packageChange, inspectionFindingId: undefined, packageChangeKinds: ["Deprecations"] },
]

test("only a linked package rename replaces reviews missing from the current list", () => {
	const packageRename = {
		...packageChange,
		inspectionFindingFingerprint: "rename",
		replacedReviewFingerprints: ["v1", "v2", "current"],
	}
	expect(getReplacedReviewFingerprints([packageRename], new Map())).toEqual(new Set())
	const findingIdsByFingerprint = new Map([
		["rename", "id"],
		["current", "other"],
	])
	expect(getReplacedReviewFingerprints([packageRename], findingIdsByFingerprint)).toEqual(new Set(["v1", "v2"]))
})

test("separate actions sharing a finding are paged once and the notice follows", () => {
	const first = toPackageIssuePage(["first"], packageChanges, true, 0, 1)
	const second = toPackageIssuePage(["first"], packageChanges, true, 1, 2)
	expect(first.findingCount).toBe(3)
	expect([...first.inspectionPackageChanges, ...second.inspectionPackageChanges]).toEqual(packageChanges)
	expect(
		toPackageIssuePage(["first"], packageChanges, false, 0, 5, ["Breaking changes", "New features"]).findingCount,
	).toBe(2)
	expect(toPackageIssuePage(["first", "old"], packageChanges, true, 0, 5, ["stackHealth"]).findingCount).toBe(4)
	expect(toPackageIssuePage([], packageChanges, true, 0, 5, ["Deprecations"]).findingCount).toBe(1)
})
test("status counts count actions once and type counts reflect selected statuses across all pages", () => {
	const rows = [
		{ id: "first", status: "reopened" as const },
		{ id: "old", status: "fixed" as const },
	]
	expect(toPackageFilterCounts(rows, packageChanges, true)).toEqual({
		actionable: 3,
		fixed: 1,
		"Breaking changes": 1,
		"New features": 2,
		Deprecations: 1,
	})
	expect(toPackageFilterCounts(rows, packageChanges, true, ["fixed"], ["New features", "Breaking changes"])).toEqual({
		actionable: 2,
	})
	expect(toPackageFilterCounts(rows, packageChanges, true, ["open"], ["Deprecations"])).toEqual({
		actionable: 1,
		Deprecations: 1,
	})
})
