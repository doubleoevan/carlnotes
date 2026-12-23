// run Tech Stack over the files of a test and return what the report publishes
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { runWithoutBackoff } from "./goModuleTestFixtures"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { findPackageChangeFindings, type PackageChangeRead } from "./packageChangeFinder"
import { source as npmSource } from "./packageChangeTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

type ReadPackageReportOptions = Partial<Omit<PackageChangeRead, "metadata" | "save">> & {
	snapshotFiles: Map<string, string>
	// the files beside the selection, such as a lockfile
	packageMetadata?: [string, string][]
}

type PackageReport = {
	packageChanges: InspectionPackageChange[]
	packageCoverageGaps: PackageCoverageGap[]
	// each Fix Prompt's guidance by the id of its package change
	fixes: Record<string, string>
	findings: VerifiedInspectionFinding[]
	unfinishedSubjects: string[]
}

/**
 * Runs the finder with no wait between retries, no paid ranking and the releases of the shared npm fixture.
 */
export async function readPackageReport({
	snapshotFiles,
	packageMetadata = [],
	...packageChangeRead
}: ReadPackageReportOptions): Promise<PackageReport> {
	const savedReport = {
		packageChanges: [] as InspectionPackageChange[],
		packageCoverageGaps: [] as PackageCoverageGap[],
		fixes: {} as Record<string, string>,
	}
	const findingPass = await runWithoutBackoff(() =>
		findPackageChangeFindings({
			inspectionKind: "upgrades",
			snapshotFiles,
			sourceRead: readTestSource(snapshotFiles, "upgrades"),
			modulePaths: null,
			context: { releases: [], pages: [], costDollars: 0 },
			pass: toFreshInspectionFindingPass(10),
			savePass: async () => {},
			// the ranking is a model call. a requested Stop skips the ranking
			stopRequested: async () => true,
			packageChangeRead: {
				isPrivate: false,
				loadPackageEvidence: async () => ({ ...npmSource, publishedAtByPackageVersion: { "1.2.0": "2026-05-01" } }),
				...packageChangeRead,
				metadata: new Map(packageMetadata),
				save: async (packageChanges, _, fixGuidanceByPackageChangeActionId, packageCoverageGaps) => {
					Object.assign(savedReport, { packageChanges, packageCoverageGaps, fixes: fixGuidanceByPackageChangeActionId })
				},
			},
		}),
	)
	return { ...savedReport, findings: findingPass.findings, unfinishedSubjects: findingPass.unfinishedSubjects ?? [] }
}
