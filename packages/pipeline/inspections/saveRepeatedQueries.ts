// the findings that report the query of another finding, among the reports and the stored findings
import { toRecheckedFindings } from "./inspectionCheckOrder"
import { matchStoredInspectionFindings, readSymbolLines, toSymbolLinesHash } from "./inspectionFindingFingerprint"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import type { RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { findRepeatedQueries, hasSeveralQueries, type QueryFinding } from "./repeatedQueries"

/**
 * Saves the fingerprint of each finding that reports a query again, with the fingerprint of the finding at the query. The
 * stored findings include the dismissed ones, because a dismissed query keeps its repeats out of the report.
 */
export async function saveRepeatedQueries({
	inspectionKind,
	snapshotFiles,
	storedFindings,
	checkpointStore,
	signal,
	pinnedInspection,
}: RecheckInspectionFindingsOptions): Promise<void> {
	const checkpoint = await checkpointStore.read()
	if (!checkpoint) {
		return
	}

	// add the stored findings that the pass did not report, if their lines are still the ones that an Inspection last saw
	const reports = matchStoredInspectionFindings({ storedFindings, reports: checkpoint.pass.findings })
	const reportedFingerprints = new Set(reports.map((report) => report.fingerprint))
	const unreportedFindings = [
		...toRecheckedFindings({ storedFindings, reports, results: {} }),
		...storedFindings.filter(
			({ status, fingerprint }) => status === "dismissed" && !reportedFingerprints.has(fingerprint),
		),
	].flatMap((storedFinding) => {
		const { filePath, focusLine, symbolLinesHash } = storedFinding
		const fileText = snapshotFiles.get(filePath)
		if (fileText === undefined || !focusLine) {
			return []
		}

		// compare the lines with the ones that were last seen
		const currentLinesHash = toSymbolLinesHash(readSymbolLines({ ...storedFinding, fileText }))
		return currentLinesHash === symbolLinesHash ? [{ ...storedFinding, focusLine }] : []
	})

	// stop here if no two findings can report one query
	const inspectionFindings = [...reports, ...unreportedFindings]
	if (!hasSeveralQueries(inspectionFindings)) {
		return
	}

	// save fingerprints, because a new report has no id yet
	const snapshotEvidence = await readSnapshotEvidence({ snapshotFiles, inspectionKind, signal, pinnedInspection })
	const repeatedQueries = Object.fromEntries(
		[...findRepeatedQueries<QueryFinding & { fingerprint: string }>(inspectionFindings, snapshotEvidence)].map(
			([repeatedFinding, queryFinding]) => [repeatedFinding.fingerprint, queryFinding.fingerprint],
		),
	)
	await checkpointStore.write({ ...checkpoint, repeatedQueries }, 0)
}
