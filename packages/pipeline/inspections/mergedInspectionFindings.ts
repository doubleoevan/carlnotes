// the findings that repeat another one. each keeps its row, and stays out of the counts, the score and the lists until
// the finding that it was merged into is fixed
import { actionableInspectionFindingStatuses } from "@carlnotes/contracts/inspectionFindings"
import type {
	InspectionFindingChanges,
	InspectionFindingChangesOptions,
	InspectionFindingUpdate,
} from "./inspectionFindingChanges"
import { toHigherPriority } from "./mergeInspectionEvidence"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// what the comparison knows once every report and every recheck is applied
type MergeInspectionFindingsOptions = {
	comparison: Pick<
		InspectionFindingChangesOptions,
		"storedFindings" | "lastMergedFindings" | "repeatedQueries" | "withoutComparison"
	>
	reports: Pick<VerifiedInspectionFinding, "fingerprint" | "mergedFingerprints">[]
	changes: Pick<InspectionFindingChanges, "inserts" | "updates">
	// the id of each stored and reported finding, and the ids of the reported ones
	findingIdsByFingerprint: ReadonlyMap<string, string>
	reportedIds: ReadonlySet<string>
}

// a merged finding and the one that stays, both by id or both by fingerprint
type InspectionFindingMerge = [mergedFinding: string, keptFinding: string]

/**
 * Returns the merged findings by their ids, each with the id of the finding that stays, and raises the one that stays to
 * the severity of the findings that report the same query.
 */
export function mergeInspectionFindings({
	comparison,
	reports,
	changes,
	findingIdsByFingerprint,
	reportedIds,
}: MergeInspectionFindingsOptions): Record<string, string> {
	// each finding as this Inspection leaves it
	const { storedFindings, lastMergedFindings = {}, repeatedQueries = {}, withoutComparison } = comparison
	const insertedFindings = changes.inserts.map((insert) => ({
		...insert,
		status: "open" as const,
		isNotInspected: false,
	}))
	const findingsById = applyFindingUpdates([...storedFindings, ...insertedFindings], changes.updates)
	const isUnfixed = (findingId: string): boolean => {
		const inspectionFinding = findingsById.get(findingId)
		return !!inspectionFinding && inspectionFinding.status !== "fixed" && !inspectionFinding.isNotInspected
	}

	// the merges of this Inspection by id. a finding that is not open any more needs none
	const toMergesById = (merges: InspectionFindingMerge[]): InspectionFindingMerge[] =>
		merges.flatMap(([mergedFingerprint, keptFingerprint]) => {
			const mergedId = findingIdsByFingerprint.get(mergedFingerprint)
			const keptId = findingIdsByFingerprint.get(keptFingerprint)
			const mergedStatus = mergedId && findingsById.get(mergedId)?.status
			const isOpen = actionableInspectionFindingStatuses.some((status) => status === mergedStatus)
			return mergedId && keptId && mergedId !== keptId && isOpen ? [[mergedId, keptId]] : []
		})

	// the repeated queries, and the reports that the end of the read or this comparison merged
	const queryMerges = toMergesById(Object.entries(repeatedQueries))
	const reportMerges = toMergesById(
		reports.flatMap(({ fingerprint, mergedFingerprints = [] }) =>
			mergedFingerprints.map((mergedFingerprint): InspectionFindingMerge => [mergedFingerprint, fingerprint]),
		),
	)

	// the merges of the last report too, except of a finding that a finished comparison reports on its own again
	const merges = [
		...queryMerges,
		...reportMerges.filter(([mergedId]) => !reportedIds.has(mergedId)),
		...Object.entries(lastMergedFindings).filter(([mergedId]) => withoutComparison || !reportedIds.has(mergedId)),
	]

	// end a merge if only the finding that stays is fixed. two fixed ones stay merged, so that one fix counts once
	const mergedFindings: Record<string, string> = {}
	const toKeptId = (findingId: string): string => {
		const keptId = mergedFindings[findingId]
		return keptId ? toKeptId(keptId) : findingId
	}
	for (const [mergedId, keptId] of merges) {
		// never merge a finding into one that was merged into it
		const isOver = isUnfixed(mergedId) && !isUnfixed(keptId)
		if (!mergedFindings[mergedId] && !isOver && toKeptId(keptId) !== mergedId) {
			mergedFindings[mergedId] = keptId
		}
	}

	// raise the finding that stays for each query, except one that a person dismissed
	for (const [mergedId, queryId] of queryMerges) {
		const keptId = toKeptId(queryId)
		const mergedFinding = findingsById.get(mergedId)
		const keptFinding = findingsById.get(keptId)
		if (mergedFindings[mergedId] !== queryId || !mergedFinding || !keptFinding || keptFinding.status === "dismissed") {
			continue
		}

		// write the higher severity and impact, which a further merge compares with
		const higherPriority = toHigherPriority(keptFinding, mergedFinding)
		findingsById.set(keptId, { ...keptFinding, ...higherPriority })
		changes.updates.push({ id: keptId, fields: higherPriority })
	}
	return mergedFindings
}

/**
 * Returns the findings by their ids with the fields that the updates set, in the order of the updates.
 */
export function applyFindingUpdates<Finding extends { id: string }>(
	inspectionFindings: Finding[],
	updates: InspectionFindingUpdate[],
): Map<string, Finding> {
	const findingsById = new Map(inspectionFindings.map((inspectionFinding) => [inspectionFinding.id, inspectionFinding]))
	for (const { id, fields } of updates) {
		// an undefined field changes nothing
		const changedFields = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
		const inspectionFinding = findingsById.get(id)
		if (inspectionFinding) {
			findingsById.set(id, { ...inspectionFinding, ...changedFields })
		}
	}
	return findingsById
}
