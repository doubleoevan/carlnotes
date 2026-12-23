import { expect, test } from "bun:test"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { listReportedGaps } from "./packageCoverage"

const toGaps = (gapCount: number): PackageCoverageGap[] =>
	Array.from({ length: gapCount }, (_gap, i) => ({
		packageName: `com.acme:kettle-${i}`,
		packageCoverageReason: "Maven Central did not list this package.",
	}))

test("a gap that two workspaces share is listed once", () => {
	const packageCoverageGaps = toGaps(2)
	expect(listReportedGaps([...packageCoverageGaps, ...toGaps(2)])).toEqual(packageCoverageGaps)
})

test("a long list ends with the number of gaps that it leaves out", () => {
	const reportedGaps = listReportedGaps(toGaps(5_400))
	expect(reportedGaps).toHaveLength(2_001)
	expect(reportedGaps.at(-1)).toEqual({
		packageCoverageReason: "Incomplete package checks that are not listed: 3,400.",
	})
	expect(listReportedGaps(toGaps(2_000))).toHaveLength(2_000)
})
