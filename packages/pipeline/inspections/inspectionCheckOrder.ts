// the order in which an Inspection checks its findings, so that a limit reached early leaves out the least severe ones
import {
	type InspectionFindingSeverity,
	inspectionFindingSeverities,
	recheckableInspectionFindingStatuses,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"
import type { RecheckCandidate } from "./inspectionRecheckPages"
import type { InspectionFileChanges } from "./inspectionRepositoryMap"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// how many findings an Inspection checks at once, as many as the files it reads at once
export const MAX_PARALLEL_CHECKS = 8

// the place of a finding that an earlier Inspection left without a check, right after the critical ones
const MISSED_CHECK_ORDER = 1

/**
 * Returns a finding's place in the order of the checks, lowest first: a critical one, then one that an earlier
 * Inspection left without its second check, then the rest by severity.
 */
export function toCheckOrder(severity: InspectionFindingSeverity, storedFinding?: RecheckCandidate): number {
	// put a critical finding first, and a stored one without its second check next
	if (severity === "critical") {
		return 0
	}
	if (storedFinding && !(storedFinding.hasFixGuidance ?? storedFinding.fixGuidance)) {
		return MISSED_CHECK_ORDER
	}

	// give the rest 2 for high, 3 for medium and 4 for low
	return MISSED_CHECK_ORDER + inspectionFindingSeverities.indexOf(severity)
}

/**
 * Returns the stored findings that the pass did not report, in a status that a recheck can change and with no stored
 * result, in the order of their rechecks.
 */
export function toRecheckedFindings({
	storedFindings,
	reports,
	results,
	fileChanges,
	unverifiedFindingIds,
}: {
	storedFindings: RecheckCandidate[]
	reports: VerifiedInspectionFinding[]
	results: Record<string, InspectionRecheckResult>
	fileChanges?: InspectionFileChanges
	unverifiedFindingIds?: ReadonlySet<string>
}): RecheckCandidate[] {
	// the fingerprints the pass reported, with each report matched to a stored row, and those it merged into a report
	const matchedReports = matchStoredInspectionFindings({ storedFindings, reports })
	const reportedFingerprints = new Set(matchedReports.map((report) => report.fingerprint))
	const mergedFingerprints = new Set(matchedReports.flatMap((report) => report.mergedFingerprints ?? []))

	// the findings left to recheck, in a stable order: fixed unverified ones first, then by the order of the checks, then
	// the ones with a changed cited file before the ones whose cited files are all unchanged. a merged finding is still
	// there, but one marked fixed needs its recheck to reopen
	const findingsToRecheck = storedFindings.filter(
		({ id, status, fingerprint }) =>
			recheckableInspectionFindingStatuses.includes(status) &&
			!reportedFingerprints.has(fingerprint) &&
			(status === "fixedUnverified" || !mergedFingerprints.has(fingerprint)) &&
			!results[id],
	)

	// the three sort keys. a finding that the last Inspection left unverified has the place of one without a second check,
	// so that a small allowance reaches every finding after a few Inspections
	const toFixedUnverifiedOrder = (inspectionFinding: RecheckCandidate): number =>
		inspectionFinding.status === "fixedUnverified" ? 0 : 1
	const toRecheckOrder = (inspectionFinding: RecheckCandidate): number => {
		const checkOrder = toCheckOrder(inspectionFinding.severity, inspectionFinding)
		return unverifiedFindingIds?.has(inspectionFinding.id) ? Math.min(checkOrder, MISSED_CHECK_ORDER) : checkOrder
	}
	// Use the page’s saved priority when the cited lines are no longer in memory.
	const toChangedCitedFileOrder = (inspectionFinding: RecheckCandidate): number => {
		if (inspectionFinding.hasChangedCitation !== undefined) {
			return inspectionFinding.hasChangedCitation ? 0 : 1
		}
		// Check every site on findings supplied with their full evidence.
		const citedPaths = [
			inspectionFinding.filePath,
			...(inspectionFinding.qualityEvidence?.sites ?? []).map(({ path: citedPath }) => citedPath),
		]
		return citedPaths.some((citedPath) => fileChanges?.changedPaths.has(citedPath)) ? 0 : 1
	}
	return findingsToRecheck.toSorted(
		(firstInspectionFinding, secondInspectionFinding) =>
			toFixedUnverifiedOrder(firstInspectionFinding) - toFixedUnverifiedOrder(secondInspectionFinding) ||
			toRecheckOrder(firstInspectionFinding) - toRecheckOrder(secondInspectionFinding) ||
			toChangedCitedFileOrder(firstInspectionFinding) - toChangedCitedFileOrder(secondInspectionFinding),
	)
}
