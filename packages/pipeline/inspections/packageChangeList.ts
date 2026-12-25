// limit how many package changes one Inspection keeps and reports. a crafted package can name a used API in a million
// lines of its release notes
import { setImmediate as waitForOtherJobs } from "node:timers/promises"
import {
	type InspectionPackageChange,
	type PackageCoverageGap,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { spendSteps, type WorkBudget } from "./workBudget"

// how many uses the changes of one registry can list. a change takes the memory of about 50 uses itself, and a full list
// takes about 160 MB
const MAX_LISTED_CALL_SITES = 20_000_000
const CALL_SITES_PER_CHANGE = 50

const FULL_LIST_REASON =
	"The packages of this repository have more changes than Carl compares, so Carl stopped before the rest."

/** The changes of one registry's packages until equal changes of several workspaces become one. */
export type PackageChangeList = WorkBudget & {
	packageChanges: InspectionPackageChange[]
	packageCoverageGaps: PackageCoverageGap[]
}

/**
 * Creates the empty list of one registry.
 */
export function createPackageChangeList(packageCoverageGaps: PackageCoverageGap[]): PackageChangeList {
	return { packageChanges: [], packageCoverageGaps, remainingSteps: MAX_LISTED_CALL_SITES }
}

type AddPackageChangesOptions = {
	packageChangeList: PackageChangeList
	// the changes of one package in one workspace, and the package's repository
	packageChanges: InspectionPackageChange[]
	packageRepositoryUrl: string | undefined
}

/**
 * Adds a workspace's changes to its registry's list. Returns false once the list is full, which leaves one gap.
 */
export async function addPackageChanges({
	packageChangeList,
	packageChanges,
	packageRepositoryUrl,
}: AddPackageChangesOptions): Promise<boolean> {
	// let the worker's other jobs run. a package of thousands of workspaces takes seconds
	await waitForOtherJobs()

	// stop at the first change that the list has no room for
	for (const packageChange of packageChanges) {
		if (!spendSteps(packageChangeList, CALL_SITES_PER_CHANGE + packageChange.packageCallSites.length)) {
			packageChangeList.packageCoverageGaps.push({ packageCoverageReason: FULL_LIST_REASON })
			return false
		}

		// the changes of a package link to its repository
		packageChangeList.packageChanges.push({ ...packageChange, packageRepositoryUrl })
	}
	return true
}

// how many changes one report lists, how many characters they take, and how many uses each of them names. every view of
// the report reads all of them
const MAX_REPORTED_CHANGES = 2_000
const MAX_REPORT_LENGTH = 10_000_000
const MAX_REPORTED_CALL_SITES = 1_000

/**
 * Lists the changes of a report with the most impact first. A longer list leaves a gap with the number of the rest.
 */
export function listReportedChanges(
	packageChanges: InspectionPackageChange[],
	packageCoverageGaps: PackageCoverageGap[],
): InspectionPackageChange[] {
	const orderedPackageChanges = selectInspectionPackageChanges(packageChanges)
	const reportedChanges: InspectionPackageChange[] = []
	let reportLength = 0
	for (const packageChange of orderedPackageChanges.slice(0, MAX_REPORTED_CHANGES)) {
		// the reason of a change still counts every use
		packageChange.packageCallSites = packageChange.packageCallSites.slice(0, MAX_REPORTED_CALL_SITES)
		reportLength += JSON.stringify(packageChange).length
		if (reportLength > MAX_REPORT_LENGTH) {
			break
		}
		reportedChanges.push(packageChange)
	}

	// say how many changes the report leaves out
	const omittedCount = orderedPackageChanges.length - reportedChanges.length
	if (omittedCount > 0) {
		const packageCoverageReason = `Package changes with less impact that are not listed: ${omittedCount.toLocaleString("en")}.`
		packageCoverageGaps.push({ packageCoverageReason })
	}
	return reportedChanges
}
