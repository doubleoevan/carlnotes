import { afterAll, expect, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import {
	getReplacedReviewFingerprints,
	readPublishedPackageChangeData,
	toPackageFilterCounts,
	toPackageIssuePage,
} from "./inspectionPackageChanges"

afterAll(restoreConnectionPool)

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

test("a published change keeps its evidence in a package below a Java source root and drops build output", async () => {
	// a change whose call sites are in a package named out and in build output, and a change that build output declares
	const sourceRootFilePath = "services/orders/src/main/java/com/acme/adapter/out/OrderClient.java"
	const packageCallSite = { filePath: sourceRootFilePath, symbolName: "OrderClient", line: 12, api: "send" }
	const sourceRootChange = {
		...packageChange,
		inspectionFindingId: undefined,
		inspectionFindingFingerprint: "order-client",
		packageCallSites: [packageCallSite, { ...packageCallSite, filePath: "services/orders/build/OrderClient.java" }],
	}
	const buildOutputChange = { ...sourceRootChange, declaringWorkspacePaths: ["services/orders/build/tmp"] }

	// the rows of the latest publication and of the finding that the change's fingerprint matches
	const publicationRow = toSelectionRow(
		{
			startedAt: inspections.startedAt,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
			inspectionPackageChanges: inspections.inspectionPackageChanges,
		},
		{
			startedAt: "2026-12-01T00:00:00.000Z",
			commitSha: "abc1234",
			commitSubject: "Add the order client",
			inspectionPackageChanges: { rows: [sourceRootChange, buildOutputChange], incomplete: false },
		},
	)
	const findingRow = toSelectionRow(
		{
			id: inspectionFindings.id,
			fingerprint: inspectionFindings.fingerprint,
			status: inspectionFindings.status,
			filePath: inspectionFindings.filePath,
		},
		{ id: "finding-1", fingerprint: "order-client", status: "open", filePath: sourceRootFilePath },
	)
	stubConnectionPool(({ text }) => (text.includes('from "inspections"') ? [publicationRow] : [findingRow]))

	// the stored finding and the call site below the source root stay, and build output leaves
	const { page: changePage } = await readPublishedPackageChangeData("topic-1")
	expect(changePage.inspectionPackageChanges).toHaveLength(1)
	expect(changePage.inspectionPackageChanges[0]).toMatchObject({
		inspectionFindingId: "finding-1",
		packageCallSites: [packageCallSite],
	})
})
