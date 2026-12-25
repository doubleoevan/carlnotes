// check the limits of the package changes that one Inspection keeps and reports
import { expect, test } from "bun:test"
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { addPackageChanges, createPackageChangeList, listReportedChanges } from "./packageChangeList"
import { dependency, source } from "./packageChangeTestFixtures"

const [featureChange] = packageChangeCandidates(dependency, source)
const callSite = { filePath: "src/export.ts", symbolName: "list", api: "page", line: 2 }

// a change of the shared package with other fields
const toPackageChange = (changeFields: Partial<InspectionPackageChange>): InspectionPackageChange => ({
	...(featureChange as InspectionPackageChange),
	...changeFields,
})

test("a list stops before the calls of its changes fill the worker's memory", async () => {
	const packageCoverageGaps: PackageCoverageGap[] = []
	const packageChangeList = createPackageChangeList(packageCoverageGaps)
	const packageRepositoryUrl = "https://github.com/acme/pages"

	// each change has six million calls in a list of its own. the fourth change does not fit
	const packageChanges = Array.from({ length: 9 }, () => toPackageChange({ packageCallSites: new Array(6_000_000) }))
	expect(await addPackageChanges({ packageChangeList, packageChanges, packageRepositoryUrl })).toBe(false)
	expect(packageChangeList.packageChanges).toHaveLength(3)
	expect(packageChangeList.packageChanges[0]).toMatchObject({ packageRepositoryUrl })
	expect(packageCoverageGaps).toEqual([
		{
			packageCoverageReason:
				"The packages of this repository have more changes than Carl compares, so Carl stopped before the rest.",
		},
	])
})

test("a report lists 2,000 changes with the most impact first and counts the rest", () => {
	const packageChanges = Array.from({ length: 2_500 }, (_, changeIndex) =>
		toPackageChange({ packageChangeSummary: `Add option ${changeIndex}`, packageChangeImpactScore: changeIndex }),
	)
	const packageCoverageGaps: PackageCoverageGap[] = []
	const reportedChanges = listReportedChanges(packageChanges, packageCoverageGaps)
	expect(reportedChanges).toHaveLength(2_000)
	expect(reportedChanges[0]?.packageChangeSummary).toBe("Add option 2499")
	expect(packageCoverageGaps).toEqual([
		{ packageCoverageReason: "Package changes with less impact that are not listed: 500." },
	])
})

test("a report names 1,000 calls of one change and ends before its texts grow too long", () => {
	const packageCallSites = Array.from({ length: 1_500 }, (_, callIndex) => ({ ...callSite, line: callIndex + 1 }))
	const [reportedChange] = listReportedChanges([toPackageChange({ packageCallSites })], [])
	expect(reportedChange?.packageCallSites).toEqual(packageCallSites.slice(0, 1_000))

	// a name of 100,000 characters at 60 calls makes a change of six million characters
	const longCallSites = Array.from({ length: 60 }, () => ({ ...callSite, api: "k".repeat(100_000) }))
	const packageChanges = Array.from({ length: 3 }, () => toPackageChange({ packageCallSites: longCallSites }))
	const packageCoverageGaps: PackageCoverageGap[] = []
	expect(listReportedChanges(packageChanges, packageCoverageGaps)).toHaveLength(1)
	expect(packageCoverageGaps).toEqual([
		{ packageCoverageReason: "Package changes with less impact that are not listed: 2." },
	])
})
