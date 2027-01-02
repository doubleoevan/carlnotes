import type { DbTransaction } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, eq, inArray, ne, or, type SQL } from "drizzle-orm"
import type { CompareInspectionFindingsOptions } from "./compareInspectionFindings"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"

// Read proofs, grading fields and server names only for rows the comparison can change.
function loadComparisonRows(transaction: DbTransaction, topicId: string, filter: SQL | undefined) {
	return transaction
		.select({
			id: inspectionFindings.id,
			fingerprint: inspectionFindings.fingerprint,
			firstInspectionId: inspectionFindings.firstInspectionId,
			lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
			status: inspectionFindings.status,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			findingType: inspectionFindings.findingType,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			symbolLinesHash: inspectionFindings.symbolLinesHash,
			isNotInspected: inspectionFindings.isNotInspected,
			privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
			securityProof: inspectionFindings.securityProof,
			// and the fields the report card grades
			subject: inspectionFindings.subject,
			severity: inspectionFindings.severity,
			impact: inspectionFindings.impact,
			isOnHotPath: inspectionFindings.isOnHotPath,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), filter))
}

/** Look up direct identities first. Resolve encrypted symbol and path aliases only on a miss. */
export async function loadComparisonFindings(
	transaction: DbTransaction,
	topicId: string,
	options: CompareInspectionFindingsOptions,
	inScope: (row: { filePath: string }) => boolean,
) {
	// Include previously merged identities and the explicit recheck and proof targets.
	const reports = options.reports.filter(inScope)
	const targetInspectionFindingIds = [
		...new Set([...Object.keys(options.recheckResults), ...Object.keys(options.securityProofUpdates ?? {})]),
	]
	const onlyRollouts = options.withoutComparison && !options.interim
	const fingerprints = [
		...new Set(reports.flatMap((report) => [report.fingerprint, ...(report.mergedFingerprints ?? [])])),
	]
	// A complete snapshot clears stale missing-file flags without an identity lookup.
	const hasMissingSnapshotFiles =
		!options.withoutComparison && options.treePaths.keys().some((path) => !options.snapshotFiles.has(path))
	const direct = or(
		!hasMissingSnapshotFiles && !options.withoutComparison ? eq(inspectionFindings.isNotInspected, true) : undefined,
		ne(inspectionFindings.status, "fixed"),
		inArray(inspectionFindings.id, targetInspectionFindingIds),
		inArray(inspectionFindings.fingerprint, fingerprints),
	)
	const storedFindings = (await loadComparisonRows(transaction, topicId, direct)).filter(inScope)
	// A missing snapshot file can change the coverage flag of a fixed issue too.
	const knownFingerprints = new Set(storedFindings.map((row) => row.fingerprint))
	const unmatchedReports = reports.filter((report) => !knownFingerprints.has(report.fingerprint))
	if (!unmatchedReports.length && !hasMissingSnapshotFiles) {
		return { storedFindings, reports: matchStoredInspectionFindings({ storedFindings, reports, onlyRollouts }) }
	}
	const unmatchedFindingTypes = [...new Set(unmatchedReports.map((report) => report.findingType))]
	const identities = await transaction
		.select({
			id: inspectionFindings.id,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			findingType: inspectionFindings.findingType,
			fingerprint: inspectionFindings.fingerprint,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			isNotInspected: inspectionFindings.isNotInspected,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				eq(inspectionFindings.status, "fixed"),
				hasMissingSnapshotFiles ? undefined : inArray(inspectionFindings.findingType, unmatchedFindingTypes),
			),
		)
	// Retain all candidate identities so an ambiguous name never turns into a unique match.
	const candidates = identities.filter((row) => !knownFingerprints.has(row.fingerprint) && inScope(row))
	if (!candidates.length) {
		return { storedFindings, reports: matchStoredInspectionFindings({ storedFindings, reports, onlyRollouts }) }
	}
	const matchingIdentities = [...storedFindings, ...candidates]
	const matched = matchStoredInspectionFindings({
		storedFindings: matchingIdentities,
		reports,
		onlyRollouts,
	})
	const matchedKeys = new Set(matched.map((report) => report.fingerprint))
	// Include a fixed row whose coverage changed, without loading other fixed proofs.
	const matchedIds = candidates
		.filter((row) => {
			const isSnapshotFileMissing = options.treePaths.has(row.filePath) && !options.snapshotFiles.has(row.filePath)
			return (
				matchedKeys.has(row.fingerprint) || (!options.withoutComparison && isSnapshotFileMissing !== row.isNotInspected)
			)
		})
		.map((row) => row.id)
	// Fetch the proof only after resolving the encrypted matches.
	if (matchedIds.length) {
		storedFindings.push(...(await loadComparisonRows(transaction, topicId, inArray(inspectionFindings.id, matchedIds))))
	}
	return { storedFindings, reports: matched }
}
