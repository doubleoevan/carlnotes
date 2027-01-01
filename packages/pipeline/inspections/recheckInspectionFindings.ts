// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	type InspectionFindingSeverity,
	type InspectionFindingStatus,
	recheckableInspectionFindingStatuses,
} from "@carlnotes/contracts/inspectionFindings"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import type { SecurityProof, TestForm } from "@carlnotes/contracts/securityProof"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { and, eq, inArray, isNotNull, or, type SQL } from "drizzle-orm"
import type { PackageRepository } from "./dependencyAddresses"
import { MAX_PARALLEL_CHECKS, toRecheckedFindings } from "./inspectionCheckOrder"
import type {
	InspectionCheckpoint,
	InspectionCheckpointStore,
	InspectionRecheckResult,
	InspectionRechecks,
} from "./inspectionCheckpoint"
import { toArchitectureAndCheckLimitCents } from "./inspectionCost"
import { findingDecision, recordDecision } from "./inspectionDecisions"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { InspectionOutage } from "./inspectionPassEnding"
import { verifyStoredEvidence } from "./inspectionRecheckEvidence"
import { sendModelRecheck } from "./inspectionRecheckModel"
import type { InspectionFileChanges } from "./inspectionRepositoryMap"
import { inspectionWriteQueue } from "./inspectionSubjectPool"
import type { PinnedInspectionRow } from "./pinnedInspection"
import type { RepositoryTreeEntry } from "./repositoryReader"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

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
	symbolLinesHash?: string
	mechanism: string
	// the severity and hot path flag the recheck checks
	severity: InspectionFindingSeverity
	isOnHotPath: boolean
}

// what the rechecks read: the commit's snapshot and tree, the Topic's stored findings, and the checkpoint
export type RecheckInspectionFindingsOptions = {
	testForm?: (filePath: string) => TestForm
	readProofMetadata?: (paths: string[]) => Promise<Map<string, string>>
	// what changed since the last read, and the stored findings that its Inspection left unverified
	fileChanges?: InspectionFileChanges
	unverifiedFindingIds?: ReadonlySet<string>
	signal?: AbortSignal
	// the Inspection that a degraded read of the snapshot is recorded on
	pinnedInspection?: Pick<PinnedInspectionRow, "inspectionId" | "topicId">
	// the repository that the files belong to, which decides the server names that a model may read
	repository: PackageRepository
	reservedCents: number
	// the row's cost, which includes paid turns whose checkpoint upload may have failed
	chargedDollars?: number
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
	fileChanges,
	unverifiedFindingIds,
	inspectionKind,
	litellmApiKey,
	snapshotFiles,
	treeEntries,
	storedFindings,
	checkpointStore,
	signal,
	reservedCents,
	chargedDollars,
	pinnedInspection,
	repository,
}: RecheckInspectionFindingsOptions): Promise<Record<string, InspectionRecheckResult>> {
	// the checkpoint holds the pass's reports and the limit that the architecture read shares with the checks
	const storedCheckpoint = await checkpointStore.read()
	if (!storedCheckpoint?.architecture) {
		throw new Error("the rechecks need the finding pass's checkpoint with its architecture read")
	}

	// let that limit grow with every finding to check, the stored ones that the pass did not report among them
	const reports = storedCheckpoint.pass.findings
	const recheckOrderInputs = { results: {}, fileChanges, unverifiedFindingIds }
	const unreportedFindings = toRecheckedFindings({ storedFindings, reports, ...recheckOrderInputs })
	const findingsToCheck = [...reports, ...unreportedFindings]
	const limitCents = toArchitectureAndCheckLimitCents({
		inspectionKind,
		reservedCents,
		checkpoint: storedCheckpoint,
		checkedFindingCount: findingsToCheck.length,
		chargedDollars,
	})
	const architecture = { ...storedCheckpoint.architecture, sharedLimitDollars: limitCents / 100 }
	const checkpoint = { ...storedCheckpoint, architecture }
	if (architecture.sharedLimitDollars !== storedCheckpoint.architecture.sharedLimitDollars) {
		await checkpointStore.write(checkpoint, 0)
	}

	// a Security report needs guidance to publish, and no recheck may use up the second check of a critical finding
	const shouldKeepHalfForSecondChecks =
		inspectionKind === "security" || findingsToCheck.some(({ severity }) => severity === "critical")
	let rechecks = toBudgetedInspectionRechecks(checkpoint, shouldKeepHalfForSecondChecks)

	// the stored findings to recheck, in the order of the checks, with no result stored by an earlier attempt
	const recheckedFindings = unreportedFindings.filter((inspectionFinding) => !rechecks.results[inspectionFinding.id])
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
	// Trust no unaffected file for a finding that the last Inspection left unverified. A caller that changed before the
	// last read can hold its fix.
	const isUnverifiedFinding = ({ id }: RecheckableInspectionFinding): boolean => !!unverifiedFindingIds?.has(id)
	const toUnaffectedPaths = (inspectionFinding: RecheckableInspectionFinding): ReadonlySet<string> | undefined =>
		isUnverifiedFinding(inspectionFinding) ? undefined : fileChanges?.unaffectedPaths
	await withInspectionBatch(
		() =>
			runWithConcurrency(
				recheckedFindings,
				Math.max(1, Math.min(MAX_PARALLEL_CHECKS, Math.floor(rechecks.limitDollars * 2))),
				async (inspectionFinding) => {
					// Resolve local evidence before spending on a recheck.
					signal?.throwIfAborted()
					const fileText = snapshotFiles.get(inspectionFinding.filePath)
					const verifyStoredEvidenceResult = verifyStoredEvidence(
						inspectionFinding,
						fileText,
						treePaths,
						snapshotEvidence,
						toUnaffectedPaths(inspectionFinding),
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
						isUnverifiedFinding: isUnverifiedFinding(inspectionFinding),
						snapshotEvidence,
						fileChanges,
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
	const storedFindings = await selectStoredInspectionFindings(
		topicId,
		or(
			inArray(inspectionFindings.status, recheckableInspectionFindingStatuses),
			inspectionKind === "security"
				? and(eq(inspectionFindings.status, "fixed"), isNotNull(inspectionFindings.securityProof))
				: undefined,
		),
	)
	// Historical fixture findings cannot be verified against the selected files.
	return inspectionKind === "upgrades"
		? storedFindings.filter((row) => !inspectionPathExclusion(row.filePath))
		: storedFindings
}

/**
 * Returns a Topic's dismissed findings.
 */
export function loadDismissedInspectionFindings(topicId: string): Promise<RecheckableInspectionFinding[]> {
	return selectStoredInspectionFindings(topicId, eq(inspectionFindings.status, "dismissed"))
}

// a Topic's stored findings that meet a condition, the oldest first
function selectStoredInspectionFindings(
	topicId: string,
	condition: SQL | undefined,
): Promise<RecheckableInspectionFinding[]> {
	return db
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
			symbolLinesHash: inspectionFindings.symbolLinesHash,
			mechanism: inspectionFindings.mechanism,
			severity: inspectionFindings.severity,
			isOnHotPath: inspectionFindings.isOnHotPath,
			securityProof: inspectionFindings.securityProof,
			fixGuidance: inspectionFindings.fixGuidance,
			evidenceDigest: inspectionFindings.evidenceDigest,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), condition))
		.orderBy(inspectionFindings.createdAt)
}

/**
 * Checks whether every recheck finished. A skipped judgment leaves the report partial even on unchanged code.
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
	return toUnverifiedFindingIds(options, checkpoint).size > 0
}

/**
 * Returns the ids of the stored findings that an Inspection neither reported nor gave a complete recheck result.
 */
export function toUnverifiedFindingIds(
	{ inspectionKind, storedFindings }: Pick<RecheckInspectionFindingsOptions, "inspectionKind" | "storedFindings">,
	{ pass, rechecks }: InspectionCheckpoint,
): Set<string> {
	// Check each stored finding independently of today's subject completion.
	const results = rechecks?.results ?? {}
	const cutFindingIds = Object.keys(results).filter((findingId) => results[findingId]?.isCut)
	// Tech Stack uses local evidence and the saved package coverage flag, with no model recheck required.
	const findingsWithoutResult =
		inspectionKind === "upgrades" ? [] : toRecheckedFindings({ storedFindings, reports: pass.findings, results })
	return new Set([...findingsWithoutResult.map(({ id }) => id), ...cutFindingIds])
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

// Give the rechecks what the architecture read and any guidance already charged leave of the shared limit, or half of it.
function toBudgetedInspectionRechecks(
	{ architecture, rechecks, guidanceDollars = 0 }: InspectionCheckpoint,
	shouldKeepHalfForSecondChecks: boolean,
): InspectionRechecks {
	const remainingLimitDollars = (architecture?.sharedLimitDollars ?? 0) - (architecture?.dollars ?? 0) - guidanceDollars
	const limitDollars = Math.max(0, shouldKeepHalfForSecondChecks ? remainingLimitDollars / 2 : remainingLimitDollars)
	return { spentDollars: 0, results: {}, ...rechecks, limitDollars }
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
