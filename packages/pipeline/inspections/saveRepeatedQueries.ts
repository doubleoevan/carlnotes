// the findings that report the query of another finding, among the reports and the stored findings
import { toRecheckedFindings } from "./inspectionCheckOrder"
import { matchStoredInspectionFindings, readSymbolLines, toSymbolLinesHash } from "./inspectionFindingFingerprint"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { recheckPages } from "./inspectionRecheckPages"
import type { RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { findRepeatedQueries, hasSeveralQueries, isQueryFinding, type QueryFinding } from "./repeatedQueries"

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
	const unreportedQueries = [
		...toRecheckedFindings({ storedFindings, reports, results: {} }),
		...storedFindings.filter(
			({ status, fingerprint }) => status === "dismissed" && !reportedFingerprints.has(fingerprint),
		),
	].filter(isQueryFinding)
	if (!hasSeveralQueries([...reports, ...unreportedQueries])) {
		return
	}

	// Read only the pages of query findings and keep their matching sites.
	const inspectionFindings: (QueryFinding & { fingerprint: string })[] = [...reports]
	for await (const page of recheckPages(unreportedQueries, signal)) {
		for (const storedFinding of page) {
			const { filePath, focusLine, symbolLinesHash, findingType, fingerprint, qualityEvidence } = storedFinding
			const fileText = snapshotFiles.get(filePath)
			if (fileText === undefined || !focusLine) {
				continue
			}

			// Skip a query if its lines have changed since the earlier report.
			const currentLinesHash = toSymbolLinesHash(readSymbolLines({ ...storedFinding, fileText }))
			if (currentLinesHash === symbolLinesHash) {
				inspectionFindings.push({ filePath, focusLine, findingType, fingerprint, qualityEvidence })
			}
		}
	}
	// Avoid reading the repository map when fewer than two current queries remain.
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
