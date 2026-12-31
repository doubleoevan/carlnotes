// the order in which an Inspection checks its findings, so that a limit reached early leaves out the least severe ones
import {
	type InspectionFindingSeverity,
	inspectionFindingSeverities,
	recheckableInspectionFindingStatuses,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// how many findings an Inspection checks at once, as many as the files it reads at once
export const MAX_PARALLEL_CHECKS = 8

/**
 * Returns a finding's place in the order of the checks, lowest first: a critical one, then one that an earlier
 * Inspection left without its second check, then the rest by severity.
 */
export function toCheckOrder(
	severity: InspectionFindingSeverity,
	storedFinding?: RecheckableInspectionFinding,
): number {
	// put a critical finding first, and a stored one without its second check next
	if (severity === "critical") {
		return 0
	}
	if (storedFinding && !storedFinding.fixGuidance) {
		return 1
	}

	// give the rest 2 for high, 3 for medium and 4 for low
	return 1 + inspectionFindingSeverities.indexOf(severity)
}

/**
 * Returns the stored findings that the pass did not report, in a status that a recheck can change and with no stored
 * result, in the order of their rechecks.
 */
export function toRecheckedFindings({
	storedFindings,
	reports,
	results,
	unchangedFiles,
}: {
	storedFindings: RecheckableInspectionFinding[]
	reports: VerifiedInspectionFinding[]
	results: Record<string, InspectionRecheckResult>
	unchangedFiles?: ReadonlySet<string>
}): RecheckableInspectionFinding[] {
	// the fingerprints the pass reported, with each report matched to a stored row
	const matchedReports = matchStoredInspectionFindings({ storedFindings, reports })
	const reportedFingerprints = new Set(matchedReports.map((report) => report.fingerprint))

	// the findings left to recheck, in a stable order: fixed unverified ones first, then by the order of the checks, then
	// the ones with a changed cited file before the ones whose cited files are all unchanged
	const findingsToRecheck = storedFindings.filter(
		(inspectionFinding) =>
			recheckableInspectionFindingStatuses.includes(inspectionFinding.status) &&
			!reportedFingerprints.has(inspectionFinding.fingerprint) &&
			!results[inspectionFinding.id],
	)

	// the first and the last sort key, each 0 for a finding that goes first
	const toFixedUnverifiedOrder = (inspectionFinding: RecheckableInspectionFinding): number =>
		inspectionFinding.status === "fixedUnverified" ? 0 : 1
	const toChangedCitedFileOrder = (inspectionFinding: RecheckableInspectionFinding): number => {
		const citedPaths = [
			inspectionFinding.filePath,
			...(inspectionFinding.qualityEvidence?.sites ?? []).map(({ path: citedPath }) => citedPath),
		]
		return citedPaths.every((citedPath) => unchangedFiles?.has(citedPath)) ? 1 : 0
	}
	return findingsToRecheck.toSorted(
		(firstInspectionFinding, secondInspectionFinding) =>
			toFixedUnverifiedOrder(firstInspectionFinding) - toFixedUnverifiedOrder(secondInspectionFinding) ||
			toCheckOrder(firstInspectionFinding.severity, firstInspectionFinding) -
				toCheckOrder(secondInspectionFinding.severity, secondInspectionFinding) ||
			toChangedCitedFileOrder(firstInspectionFinding) - toChangedCitedFileOrder(secondInspectionFinding),
	)
}
