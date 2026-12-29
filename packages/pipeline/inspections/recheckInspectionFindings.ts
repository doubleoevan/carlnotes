// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import type { SecurityProof, TestForm } from "@carlnotes/contracts/securityProof"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { and, eq, inArray, isNotNull, or } from "drizzle-orm"
import type { PackageRepository } from "./dependencyAddresses"
import type {
	InspectionCheckpoint,
	InspectionCheckpointStore,
	InspectionRecheckResult,
	InspectionRechecks,
} from "./inspectionCheckpoint"
import { toArchitectureAndRecheckLimitCents } from "./inspectionCost"
import { findingDecision, recordDecision } from "./inspectionDecisions"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { InspectionOutage } from "./inspectionPassEnding"
import { verifyStoredEvidence } from "./inspectionRecheckEvidence"
import { sendModelRecheck } from "./inspectionRecheckModel"
import { inspectionWriteQueue } from "./inspectionSubjectPool"
import type { PinnedInspectionRow } from "./pinnedInspection"
import type { RepositoryTreeEntry } from "./repositoryReader"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the stored statuses a recheck can change. a fixed or dismissed finding that is not reported stays as it is
const RECHECKED_STATUSES = new Set<InspectionFindingStatus>(["fixedUnverified", "open", "reopened"])

// a stored finding as the recheck reads it
export type RecheckableInspectionFinding = {
	id: string
	focusLine?: number
	fix?: string
	fixGuidance?: string | null
	securityProof?: SecurityProof | null
	evidenceDigest?: string | null
	fingerprint: string
	status: InspectionFindingStatus
	// where the finding is, what it is, the mechanism the recheck looks for, and the severity and hot path flag it checks
	filePath: string
	symbolName: string
	findingType: InspectionFindingType
	qualityEvidence?: VerifiedInspectionFinding["qualityEvidence"]
	startLine: number
	endLine: number
	mechanism: string
	// the severity and hot path flag the recheck checks
	severity: InspectionFindingSeverity
	isOnHotPath: boolean
}

// what the rechecks read: the commit's snapshot and tree, the Topic's stored findings, and the checkpoint
export type RecheckInspectionFindingsOptions = {
	testForm?: (filePath: string) => TestForm
	readProofMetadata?: (paths: string[]) => Promise<Map<string, string>>
	unchangedFiles?: ReadonlySet<string>
	signal?: AbortSignal
	// the Inspection that a degraded read of the snapshot is recorded on
	pinnedInspection?: Pick<PinnedInspectionRow, "inspectionId" | "topicId">
	// the repository that the files belong to, which decides the server names that a model may read
	repository: PackageRepository
	reservedCents: number
	inspectionKind: InspectionKind
	litellmApiKey?: string
	// the commit's files, its tree, the stored findings, and the checkpoint
	snapshotFiles: Map<string, string>
	treeEntries: RepositoryTreeEntry[]
	storedFindings: RecheckableInspectionFinding[]
	checkpointStore: InspectionCheckpointStore
}

/**
 * Rechecks each stored finding that the finding pass did not report, and returns every result by the stored finding's
 * id, those of an earlier attempt among them. At the limit the calls stop, and the findings left keep their status.
 */
export async function recheckInspectionFindings({
	unchangedFiles,
	inspectionKind,
	litellmApiKey,
	snapshotFiles,
	treeEntries,
	storedFindings,
	checkpointStore,
	signal,
	reservedCents,
	pinnedInspection,
	repository,
}: RecheckInspectionFindingsOptions): Promise<Record<string, InspectionRecheckResult>> {
	// the checkpoint holds the pass's reports and the limit that the architecture read shares with the rechecks
	const checkpoint = await checkpointStore.read()
	if (!checkpoint?.architecture) {
		throw new Error("the rechecks need the finding pass's checkpoint with its architecture read")
	}
	let rechecks = toBudgetedInspectionRechecks(checkpoint, checkpoint.architecture, inspectionKind, reservedCents)

	// the stored findings to recheck, fixed unverified ones first, with no result stored by an earlier attempt
	const reports = checkpoint.pass.findings
	const recheckedFindings = toRecheckedFindings({ storedFindings, reports, results: rechecks.results, unchangedFiles })
	const testProjects = new Set(treeEntries.filter((row) => row.isTestProject).map((row) => row.path))
	const treePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path))
	let hasUnsavedResult = false
	if (!recheckedFindings.length) {
		return rechecks.results
	}

	// every finding is checked against one read of the snapshot
	const snapshotEvidence = await readSnapshotEvidence({ snapshotFiles, inspectionKind, signal, pinnedInspection })
	// Preserve the first provider exception so the workflow can resume it.
	const queueCheckpointWrite = inspectionWriteQueue()
	await withInspectionBatch(
		() =>
			runWithConcurrency(
				recheckedFindings,
				Math.max(1, Math.min(4, Math.floor(rechecks.limitDollars * 2))),
				async (inspectionFinding) => {
					// Resolve local evidence before spending on a recheck.
					signal?.throwIfAborted()
					const fileText = snapshotFiles.get(inspectionFinding.filePath)
					const verifyStoredEvidenceResult = verifyStoredEvidence(
						inspectionFinding,
						fileText,
						treePaths,
						snapshotEvidence,
						unchangedFiles,
					)
					if (verifyStoredEvidenceResult === "possiblyMoved") {
						await queueCheckpointWrite(async () => {
							recordDecision(
								checkpoint.pass,
								findingDecision(
									inspectionFinding,
									"recheck",
									"unresolved",
									"An excluded site or possible move prevents a local absence check.",
								),
							)
							hasUnsavedResult = true
						})
						return
					}

					// Batch local judgments into the next checkpoint.
					if (verifyStoredEvidenceResult) {
						await queueCheckpointWrite(async () => {
							if (verifyStoredEvidenceResult.mechanismStatus === "absent") {
								const reason = treePaths.has(inspectionFinding.filePath)
									? "The original symbol is absent from the file and the selected tree."
									: "The pinned tree no longer contains the cited file or symbol."
								// Retain the original coordinate even when the file disappeared.
								recordDecision(checkpoint.pass, findingDecision(inspectionFinding, "recheck", "removed", reason))
							}
							rechecks = toRechecksWithResult(rechecks, inspectionFinding.id, verifyStoredEvidenceResult)
							hasUnsavedResult = true
						})
						return
					}
					// Only verified local evidence can prove that a project adopted a change.
					if (fileText === undefined || skipModelRecheck(inspectionKind, rechecks)) {
						return
					}

					// Isolate a failed recheck to one finding.
					const modelRecheck = await sendModelRecheck({
						testProjects,
						checkpointStore,
						inspectionKind,
						inspectionFinding,
						snapshotEvidence,
						unchangedFiles,
						litellmApiKey,
						signal,
						repository,
					}).catch((error) => skipRecheck(error, checkpointStore, signal))
					if (!modelRecheck) {
						return
					}

					await queueCheckpointWrite(async () => {
						// Retain the current status if the answer cannot be interpreted.
						rechecks = { ...rechecks, spentDollars: rechecks.spentDollars + modelRecheck.dollars }
						if (modelRecheck.decision) {
							recordDecision(checkpoint.pass, modelRecheck.decision)
						}
						if (modelRecheck.result) {
							rechecks = toRechecksWithResult(rechecks, inspectionFinding.id, modelRecheck.result)
						}
						// Save the charge and all preceding judgments atomically.
						await checkpointStore.write({ ...checkpoint, rechecks }, modelRecheck.dollars)
						hasUnsavedResult = false
					})
				},
			),
		rechecks.limitDollars - rechecks.spentDollars,
	).catch((error) => {
		throw error instanceof AggregateError ? error.errors[0] : error
	})

	// the results made with no call since the last write
	if (hasUnsavedResult) {
		await checkpointStore.write({ ...checkpoint, rechecks }, 0)
	}
	return rechecks.results
}

/**
 * Returns a Topic's stored findings in a recheckable status and fixed Security findings with encrypted evidence.
 */
export async function loadRecheckableInspectionFindings(
	topicId: string,
	inspectionKind: InspectionKind,
): Promise<RecheckableInspectionFinding[]> {
	// Historical fixture findings cannot be verified against the selected files.
	const storedFindings = await db
		.select({
			id: inspectionFindings.id,
			focusLine: inspectionFindings.focusLine,
			fix: inspectionFindings.fix,
			fingerprint: inspectionFindings.fingerprint,
			status: inspectionFindings.status,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			findingType: inspectionFindings.findingType,
			qualityEvidence: inspectionFindings.qualityEvidence,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			mechanism: inspectionFindings.mechanism,
			severity: inspectionFindings.severity,
			isOnHotPath: inspectionFindings.isOnHotPath,
			securityProof: inspectionFindings.securityProof,
			fixGuidance: inspectionFindings.fixGuidance,
			evidenceDigest: inspectionFindings.evidenceDigest,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				or(
					inArray(inspectionFindings.status, [...RECHECKED_STATUSES]),
					inspectionKind === "security"
						? and(eq(inspectionFindings.status, "fixed"), isNotNull(inspectionFindings.securityProof))
						: undefined,
				),
			),
		)
		.orderBy(inspectionFindings.createdAt)
	return inspectionKind === "upgrades"
		? storedFindings.filter((row) => !inspectionPathExclusion(row.filePath))
		: storedFindings
}

/**
 * Checks whether every recheck finished. A skipped judgment cannot advance the read baseline even on unchanged code.
 */
export async function hasCompleteRechecks(options: RecheckInspectionFindingsOptions): Promise<boolean> {
	// a pass, an architecture read and guidance that all finished
	const checkpoint = await options.checkpointStore.read()
	if (
		checkpoint?.pass.ending?.status !== "finished" ||
		checkpoint.architecture?.isArchitectureIncomplete ||
		checkpoint.isGuidanceIncomplete
	) {
		return false
	}

	return !hasUnverifiedEarlierFindings(options, checkpoint)
}

/**
 * Checks for earlier findings that still need verification.
 */
export function hasUnverifiedEarlierFindings(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
): boolean {
	// Check each stored finding independently of today's subject completion.
	const { storedFindings } = options
	const reports = checkpoint.pass.findings
	const results = checkpoint.rechecks?.results ?? {}
	// Tech Stack uses local evidence and the saved package coverage flag, with no model recheck required.
	if (options.inspectionKind !== "upgrades" && toRecheckedFindings({ storedFindings, reports, results }).length) {
		return true
	}
	return Object.values(results).some((row) => row.isCut)
}

// the stored findings the pass did not report, in a status a recheck can change, that have no stored result, fixed
// unverified ones first
function toRecheckedFindings({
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

	// the findings left to recheck, in a stable order: fixed unverified ones first, then the ones with a changed cited
	// file, which a Security recheck's limit reaches before the ones whose cited files are all unchanged
	const rechecked = storedFindings.filter(
		(inspectionFinding) =>
			RECHECKED_STATUSES.has(inspectionFinding.status) &&
			!reportedFingerprints.has(inspectionFinding.fingerprint) &&
			!results[inspectionFinding.id],
	)

	// the two sort keys, each 0 for a finding that goes first
	const toFixedUnverifiedOrder = (inspectionFinding: RecheckableInspectionFinding): number =>
		inspectionFinding.status === "fixedUnverified" ? 0 : 1
	const toChangedCitedFileOrder = (inspectionFinding: RecheckableInspectionFinding): number => {
		const citedPaths = [
			inspectionFinding.filePath,
			...(inspectionFinding.qualityEvidence?.sites ?? []).map(({ path: citedPath }) => citedPath),
		]
		return citedPaths.every((citedPath) => unchangedFiles?.has(citedPath)) ? 1 : 0
	}
	return rechecked.toSorted(
		(firstInspectionFinding, secondInspectionFinding) =>
			toFixedUnverifiedOrder(firstInspectionFinding) - toFixedUnverifiedOrder(secondInspectionFinding) ||
			toChangedCitedFileOrder(firstInspectionFinding) - toChangedCitedFileOrder(secondInspectionFinding),
	)
}

// the rechecks with one more result
function toRechecksWithResult(
	rechecks: InspectionRechecks,
	findingId: string,
	result: InspectionRecheckResult | undefined,
): InspectionRechecks {
	if (!result) {
		return rechecks
	}
	return { ...rechecks, results: { ...rechecks.results, [findingId]: result } }
}

// A retry may have a smaller reservation or guidance already charged to this read.
function toBudgetedInspectionRechecks(
	{ rechecks: priorRechecks, pass: { spentDollars }, guidanceDollars = 0 }: InspectionCheckpoint,
	architecture: NonNullable<InspectionCheckpoint["architecture"]>,
	inspectionKind: InspectionKind,
	reservedCents: number,
): InspectionRechecks {
	const { sharedLimitDollars, dollars: architectureDollars } = architecture
	const rechecks: InspectionRechecks = priorRechecks ?? {
		limitDollars: Math.max(0, sharedLimitDollars - architectureDollars),
		spentDollars: 0,
		results: {},
	}

	// Never restore a larger recheck allowance than the current reservation supports.
	const spentCents = Math.ceil(spentDollars * 100)
	const limit = toArchitectureAndRecheckLimitCents({ inspectionKind, reservedCents, spentCents }) / 100
	const leftDollars = Math.min(limit, sharedLimitDollars) - architectureDollars - guidanceDollars

	// a Security incremental read rechecks its findings whatever file changed, so its rechecks keep half of what is left
	// for the guidance that the pass's new reports need to publish
	const recheckDollars = inspectionKind === "security" ? leftDollars / 2 : leftDollars
	return { ...rechecks, limitDollars: Math.max(0, Math.min(rechecks.limitDollars, recheckDollars)) }
}

function skipRecheck(error: unknown, store: InspectionCheckpointStore, signal?: AbortSignal): null {
	// preserve cancellation and the legacy retry path.
	signal?.throwIfAborted()
	if (!store.flush || error instanceof InspectionOutage) {
		throw error
	}
	return null
}

function skipModelRecheck(kind: InspectionKind, rechecks: InspectionRechecks): boolean {
	return kind === "upgrades" || rechecks.spentDollars >= rechecks.limitDollars
}
