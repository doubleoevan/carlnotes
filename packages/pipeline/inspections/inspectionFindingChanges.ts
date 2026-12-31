// the comparison's table as a pure function: from a Topic's stored findings read under the lock, the pass's reports,
// and the rechecks' results, the rows to insert, the rows to update, the Inspection Finding Events, and the four
// counts. it reads no database, so each cell of the table is tested without one

import {
	type InspectionFindingCounts,
	type InspectionFindingEventKind,
	type InspectionFindingStatus,
	recheckableInspectionFindingStatuses,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import type { SecurityProof } from "@carlnotes/contracts/securityProof"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { matchStoredInspectionFindings, readSymbolLines, toSymbolLinesHash } from "./inspectionFindingFingerprint"
import { mergeInspectionEvidence } from "./mergeInspectionEvidence"
import type { ServerNames } from "./serverPlaceholders"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the characters of a commit SHA that a note shows
const SHORT_SHA_LENGTH = 7

// a stored finding as the comparison reads it under the lock
export type StoredInspectionFinding = {
	firstInspectionId?: string | null
	securityProof?: SecurityProof | null
	id: string
	fingerprint: string
	status: InspectionFindingStatus
	// where it is, what it is, and its lines as last seen
	filePath: string
	symbolName: string
	findingType: InspectionFindingType
	startLine: number
	endLine: number
	symbolLinesHash: string
	isNotInspected: boolean
	// the real name of each server placeholder in its text
	privateServerPlaceholders?: ServerNames | null
}

// a stored finding's latest mark fixed and latest confirmed fix, which the notes and the mark's time read
export type InspectionFindingMarks = { markedFixedAt: Date | null; fixedCommitSha: string | null }

// what the table reads
export type InspectionFindingChangesOptions = {
	interim?: boolean
	preserveUnjudged?: boolean
	withoutComparison?: boolean
	inspection: { id: string; commitSha: string; startedAt: Date }
	storedFindings: StoredInspectionFinding[]
	marksByFindingId: Map<string, InspectionFindingMarks>
	// the pass's reports, the rechecks' results by stored finding id, and the commit's snapshot and tree
	reports: VerifiedInspectionFinding[]
	recheckResults: Record<string, InspectionRecheckResult>
	securityProofUpdates?: Record<string, SecurityProof>
	snapshotFiles: Map<string, string>
	treePaths: Set<string>
}

// a new row: the report with its id and the hash of its symbol's lines
type InsertedInspectionFinding = VerifiedInspectionFinding & { id: string; symbolLinesHash: string }

// a stored row's changed fields
export type InspectionFindingUpdate = {
	id: string
	fields: Partial<VerifiedInspectionFinding> & {
		// a new status with its note, the hash of the lines seen, the not inspected mark, and whether this Inspection saw it
		status?: InspectionFindingStatus
		note?: string
		symbolLinesHash?: string
		isNotInspected?: boolean
		isLastSeen?: boolean
	}
}

// an Inspection Finding Event that a change writes
type InspectionFindingChangeEvent = {
	findingId: string
	kind: InspectionFindingEventKind
	reason: string | null
}

// what the table returns
export type InspectionFindingChanges = {
	// Keep earlier identities out of the current score and chapters without changing owner marks.
	mergedFindingIds?: string[]
	inserts: InsertedInspectionFinding[]
	updates: InspectionFindingUpdate[]
	events: InspectionFindingChangeEvent[]
	counts: InspectionFindingCounts
}

/**
 * Returns the comparison's changes by the table of design.md D15: each report inserted as new or applied to its stored
 * row, and each stored finding that was not reported changed by its recheck result, with the events and the counts.
 */
export function toInspectionFindingChanges(options: InspectionFindingChangesOptions): InspectionFindingChanges {
	// the reports, each matched to its stored row if it names one under a longer or shorter name
	const { storedFindings, reports } = options
	const matchedReports = matchStoredInspectionFindings({
		storedFindings,
		reports,
		// Resolve unambiguous symbol aliases before an interim insert can shadow the original issue.
		onlyRollouts: options.withoutComparison && !options.interim,
	})
	const storedByFingerprint = new Map(storedFindings.map((storedFinding) => [storedFinding.fingerprint, storedFinding]))
	const changes: InspectionFindingChanges = {
		inserts: [],
		updates: [],
		events: [],
		counts: { newCount: 0, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 },
	}

	// each report inserted as new or applied to its stored row
	const reportedIds = new Set<string>()
	const uniqueReports = new Map(matchedReports.map((findingReport) => [findingReport.fingerprint, findingReport]))
	const mergedReports = mergeInspectionEvidence([...uniqueReports.values()])
	for (const findingReport of mergedReports) {
		// Reuse a weaker interim's row when this read first reports the stronger identity.
		const storedFinding =
			storedByFingerprint.get(findingReport.fingerprint) ??
			findingReport.mergedFingerprints
				?.map((fingerprint) => storedByFingerprint.get(fingerprint))
				.find((stored) => stored?.firstInspectionId === options.inspection.id && !reportedIds.has(stored.id))
		if (storedFinding) {
			reportedIds.add(storedFinding.id)
		}
		// Apply the final accepted revision once per fingerprint.
		applyReport({ options, changes, report: findingReport, storedFinding })
	}

	// Exclude historical aliases only after every direct match has claimed its row.
	const aliases = mergedStoredIds(mergedReports, storedByFingerprint, reportedIds)
	if (aliases.length) {
		changes.mergedFindingIds = aliases
		for (const id of aliases) {
			reportedIds.add(id)
		}
	}
	// each stored finding that was not reported, changed by its recheck result or marked by its file
	for (const storedFinding of storedFindings) {
		if (!reportedIds.has(storedFinding.id) && !options.withoutComparison) {
			// apply only verified judgments for a partial report.
			applyUnreported({ options, changes, storedFinding })
		}
	}
	return changes
}

// Preserve an independent historical row when it was also reported in its own right.
function mergedStoredIds(
	reports: VerifiedInspectionFinding[],
	stored: Map<string, StoredInspectionFinding>,
	reportedIds: Set<string>,
): string[] {
	const aliases = new Set<string>()
	for (const report of reports) {
		for (const key of report.mergedFingerprints ?? []) {
			// Preserve closed rows and every identity already claimed by a report.
			const row = stored.get(key)
			if (row && !reportedIds.has(row.id) && isOpenFinding(row)) {
				aliases.add(row.id)
			}
		}
	}
	return [...aliases]
}

function isOpenFinding(finding: StoredInspectionFinding): boolean {
	return finding.status === "open" || finding.status === "reopened"
}

// one report: a new one is inserted as open, and a stored one's cell of the table is applied
function applyReport({
	options,
	changes,
	report,
	storedFinding,
}: {
	options: InspectionFindingChangesOptions
	changes: InspectionFindingChanges
	report: VerifiedInspectionFinding
	storedFinding: StoredInspectionFinding | undefined
}): void {
	// Keep private rollout matching hints out of published rows.
	const {
		fromSkill: _fromSkill,
		rolloutWorkerSites: _workerSites,
		mergedFingerprints: _mergedFingerprints,
		...publishedReport
	} = report
	// the hash of the report's symbol's lines at the commit
	const symbolLinesHash = toSymbolLinesHash(
		readSymbolLines({ fileText: options.snapshotFiles.get(report.filePath) ?? "", ...report }),
	)

	// a report no stored row holds is new
	if (!storedFinding) {
		const id = crypto.randomUUID()
		changes.inserts.push({ ...publishedReport, id, symbolLinesHash })
		changes.events.push({ findingId: id, kind: "reported", reason: null })
		changes.counts.newCount += 1
		return
	}

	// preserve an existing mark and its evidence when comparison is unavailable.
	const { fingerprint, ...details } = publishedReport
	const reportFields = {
		...(storedFinding.fingerprint === fingerprint ? details : publishedReport),
		...toServerNameFields(storedFinding, publishedReport),
	}
	if (options.withoutComparison) {
		if (isOpenFinding(storedFinding)) {
			changes.updates.push({ id: storedFinding.id, fields: { ...reportFields, isLastSeen: true } })
		}
		return
	}

	// a dismissed finding stays dismissed, and one whose lines changed is seen again, which marks it for one mention
	const seenFields = { ...reportFields, symbolLinesHash, isNotInspected: false, isLastSeen: true }
	if (storedFinding.status === "dismissed") {
		if (storedFinding.symbolLinesHash !== symbolLinesHash) {
			changes.updates.push({
				id: storedFinding.id,
				// Never attach the prior expectation to refreshed guidance or enrich a dismissed issue.
				fields: { ...seenFields, securityProof: null },
			})
		}
		return
	}

	// a mark fixed after the Inspection started is left to the next Inspection
	if (isMarkedFixedAfterStart(options, storedFinding)) {
		return
	}

	// an open or reopened finding stays still open, and a fixed or fixed unverified one is reopened
	if (isOpenFinding(storedFinding)) {
		changes.updates.push({ id: storedFinding.id, fields: seenFields })
		// Keep interim inserts new until this Inspection finishes.
		if (storedFinding.firstInspectionId === options.inspection.id) {
			changes.counts.newCount += 1
		} else {
			changes.counts.stillOpenCount += 1
		}
		return
	}
	// Reopen only a previously fixed issue.
	reopen({ options, changes, storedFinding, fields: seenFields })
}

function applyProofUpdate(
	options: InspectionFindingChangesOptions,
	storedFinding: StoredInspectionFinding,
	changes: InspectionFindingChanges,
): void {
	// Only the matching revision can receive a test-only update.
	const updatedProof = options.securityProofUpdates?.[storedFinding.id]
	if (storedFinding.status === "fixed" && updatedProof && updatedProof.digest === storedFinding.securityProof?.digest) {
		changes.updates.push({ id: storedFinding.id, fields: { securityProof: updatedProof } })
	}
}
// one stored finding that was not reported: a file outside the snapshot is marked not inspected, and a recheck result
// changes an open, reopened, or fixed unverified finding, where a present result rewrites its severity and hot path
// flag
function applyUnreported({
	options,
	changes,
	storedFinding,
}: {
	options: InspectionFindingChangesOptions
	changes: InspectionFindingChanges
	storedFinding: StoredInspectionFinding
}): void {
	// a file in the tree but not in the snapshot is marked not inspected, and the mark clears once the snapshot holds it
	const { snapshotFiles, treePaths, recheckResults } = options
	const isNotInspected = treePaths.has(storedFinding.filePath) && !snapshotFiles.has(storedFinding.filePath)
	if (isNotInspected !== storedFinding.isNotInspected) {
		changes.updates.push({ id: storedFinding.id, fields: { isNotInspected } })
	}

	applyProofUpdate(options, storedFinding, changes)
	// A partial selection establishes file coverage independently of the recheck.
	if (options.preserveUnjudged && !recheckResults[storedFinding.id]) {
		return
	}

	// Keep fixed, dismissed, uninspected and newly marked findings out of the counts.
	const isRecheckable = recheckableInspectionFindingStatuses.includes(storedFinding.status)
	if (!isRecheckable || isNotInspected || isMarkedFixedAfterStart(options, storedFinding)) {
		return
	}

	// an absent result from a whole read sets fixed
	const recheckResult = recheckResults[storedFinding.id]
	if (recheckResult?.mechanismStatus === "absent" && !recheckResult.isCut) {
		changes.updates.push({
			id: storedFinding.id,
			fields: {
				status: "fixed",
				...(recheckResult.securityProof ? { securityProof: recheckResult.securityProof } : {}),
			},
		})
		changes.events.push({ findingId: storedFinding.id, kind: "confirmedFixed", reason: null })
		changes.counts.fixedCount += 1
		return
	}

	// a present fixed unverified finding is reopened, and any other open or reopened finding is still open
	const checkedFields = toCheckedFields(storedFinding, recheckResult)
	if (storedFinding.status === "fixedUnverified") {
		if (recheckResult?.mechanismStatus === "present") {
			reopen({ options, changes, storedFinding, fields: checkedFields })
		}
		return
	}

	// a still open finding takes the checked severity and hot path flag
	if (checkedFields.severity) {
		changes.updates.push({ id: storedFinding.id, fields: checkedFields })
	}
	changes.counts.stillOpenCount += 1
}

// the severity and hot path flag of a present result that a call returned, and none for any other result
function toCheckedFields(
	storedFinding: StoredInspectionFinding,
	recheckResult: InspectionRecheckResult | undefined,
): InspectionFindingUpdate["fields"] {
	const { mechanismStatus, severity, isOnHotPath, fixGuidance, evidenceDigest } = recheckResult ?? {}
	if (mechanismStatus !== "present" || !severity || isOnHotPath === undefined) {
		return {}
	}
	return {
		severity,
		isOnHotPath,
		...(evidenceDigest
			? {
					fixGuidance,
					evidenceDigest,
					securityProof: recheckResult?.securityProof,
					...toServerNameFields(storedFinding, recheckResult),
				}
			: {}),
	}
}

// the real names of a new text beside the stored ones, because an update can leave a title or guidance in place
function toServerNameFields(
	storedFinding: StoredInspectionFinding,
	reportOrRecheck: Pick<InspectionRecheckResult, "privateServerPlaceholders"> | undefined,
): Pick<InspectionRecheckResult, "privateServerPlaceholders"> {
	const serverNames = reportOrRecheck?.privateServerPlaceholders
	return serverNames
		? { privateServerPlaceholders: { ...storedFinding.privateServerPlaceholders, ...serverNames } }
		: {}
}

// a fixed or fixed unverified finding set reopened, with the note that says when it was fixed and where it is back
function reopen({
	options,
	changes,
	storedFinding,
	fields,
}: {
	options: InspectionFindingChangesOptions
	changes: InspectionFindingChanges
	storedFinding: StoredInspectionFinding
	fields: InspectionFindingUpdate["fields"]
}): void {
	// the note: a fix confirmed at a commit, or a mark fixed on a day
	const marks = options.marksByFindingId.get(storedFinding.id)
	const commitSha = options.inspection.commitSha.slice(0, SHORT_SHA_LENGTH)
	const note =
		storedFinding.status === "fixed"
			? `fixed at ${(marks?.fixedCommitSha ?? "an earlier commit").slice(0, SHORT_SHA_LENGTH)}, back at ${commitSha}`
			: `marked fixed on ${marks?.markedFixedAt?.toISOString().slice(0, 10) ?? "an earlier day"}, still present at ${commitSha}`

	// the reopened row, its event, and its count
	changes.updates.push({
		id: storedFinding.id,
		fields: {
			...fields,
			...(storedFinding.securityProof && !fields.securityProof ? { securityProof: null } : {}),
			status: "reopened",
			note,
		},
	})
	changes.events.push({ findingId: storedFinding.id, kind: "reopened", reason: note })
	changes.counts.reopenedCount += 1
}

// check whether a fixed unverified finding was marked fixed after the Inspection started, so it pinned its commit first
function isMarkedFixedAfterStart(
	options: InspectionFindingChangesOptions,
	storedFinding: StoredInspectionFinding,
): boolean {
	const markedFixedAt = options.marksByFindingId.get(storedFinding.id)?.markedFixedAt
	return storedFinding.status === "fixedUnverified" && !!markedFixedAt && markedFixedAt > options.inspection.startedAt
}
