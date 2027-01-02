import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { type DbTransaction, db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm"
import type { ReportRow } from "./backfillInspectionReports"
import { gradeInspection } from "./compareInspectionFindings"
import { toInspectionFindingChanges } from "./inspectionFindingChanges"
import { toWrittenInspectionFindings } from "./inspectionReportCard"
import { countRecoveredInspectionLines, recoverInspectionCoverage } from "./inspectionReportCoverage"
import { readArchivedInspectionFiles } from "./inspectionSnapshot"
import { loadPinnedInspection } from "./pinnedInspection"
import { recoverInspectionEvidence } from "./recoverInspectionEvidence"
import { applyFindingChanges, restoreInspectionChapters, toPartialInspectionFields } from "./writeInspectionComparison"

type RecoveryOptions = { apply: boolean; queueMedia: boolean }
type FindingIdentity = { id: string; fingerprint: string }
type Recovery = Awaited<ReturnType<typeof prepareRecovery>>
type ReadyRecovery = Extract<Recovery, { inspectionRow: ReportRow }>
type LockedInspection = Awaited<ReturnType<typeof lockInspections>>[number]
type StoredFindings = Awaited<ReturnType<typeof loadStoredFindings>>

type ReportRecoveryResult =
	| { reason: string }
	| { score: number | null; coverage?: string; findings?: number; lines?: number; source: string; inserted?: number }

/** Resolve archives before any locks and isolate a single report failure within the batch. */
export async function recoverInspectionReports(topicId: string, rows: ReportRow[], options: RecoveryOptions) {
	const outcomes = new Map<string, ReportRecoveryResult | { error: unknown }>()
	const ready: ReadyRecovery[] = []
	for (const row of rows) {
		// Preserve per-report preview and evidence failures.
		try {
			if (!row.commitSha || !topicId) {
				outcomes.set(row.id, { reason: "Topic deleted or commit not pinned" })
				continue
			}
			// Skip existing cards that need no database repair.
			const recovery = await prepareRecovery(row, topicId, row.commitSha, options)
			if (recovery.inspectionRow) {
				ready.push(recovery)
			} else {
				outcomes.set(row.id, recovery)
			}
		} catch (error) {
			// Continue with the other archives if one cannot be read.
			outcomes.set(row.id, { error })
		}
	}
	if (!ready.length) {
		return outcomes
	}

	// Hold the same Topic lock as the live comparison for the whole chunk.
	try {
		await db.transaction(async (transaction) => {
			const locked = await lockInspections(transaction, topicId, ready)
			const byId = new Map(locked.map((row) => [row.id, row]))
			const eligible = ready.filter(({ inspectionRow }) => byId.has(inspectionRow.id))
			const stored = locked.length ? await loadStoredFindings(transaction, topicId, eligible) : []
			const previous: FindingIdentity[] = []
			for (const recovery of ready) {
				// Recheck eligibility under lock and retain only committed identities.
				const id = recovery.inspectionRow.id
				const inspection = byId.get(id)
				if (!inspection) {
					outcomes.set(id, { reason: "already published or superseded" })
					continue
				}
				// Let a failed savepoint roll back without leaking its fingerprints.
				const inserted: FindingIdentity[] = []
				try {
					const result = await transaction.transaction((savepoint) =>
						recoverInspectionReport(savepoint, recovery, inspection, stored, previous, inserted, options.apply),
					)
					// Make the new identities available only after savepoint release.
					previous.push(...inserted)
					outcomes.set(id, result)
				} catch (error) {
					outcomes.set(id, { error })
				}
			}
		})
	} catch (error) {
		// A batch rollback invalidates every reported success in this transaction.
		for (const recovery of ready) {
			outcomes.set(recovery.inspectionRow.id, { error })
		}
	}
	return outcomes
}

/** Reconstruct only this Inspection's evidence and leave later owner edits untouched. */
async function prepareRecovery(inspectionRow: ReportRow, topicId: string, commitSha: string, options: RecoveryOptions) {
	const { id: inspectionId, kind: inspectionKind } = inspectionRow
	if (inspectionRow.card && !inspectionRow.needsEvidence) {
		// Restore missing chapter evidence before queuing a previously recovered report.
		if (options.apply && options.queueMedia) {
			await restoreInspectionChapters(inspectionId, topicId, commitSha, inspectionKind)
		}
		return { score: inspectionRow.card.score, coverage: inspectionRow.card.coverageLabel, source: "already published" }
	}
	const { checkpoint, reports, source, archivedSelectionHash, archiveReadFailed } = await recoverInspectionEvidence({
		inspectionId,
		topicId,
		commitSha,
	})
	const findingPass = checkpoint?.pass
	let evidencePending = Boolean(archiveReadFailed)
	// Reuse measured line ranges when a database checkpoint has no archived selection key.
	const measuredLines =
		!inspectionRow.lines && findingPass?.readRanges?.length
			? countRecoveredInspectionLines(inspectionKind, findingPass, new Map())
			: 0
	// Restore older reads from their archived selection.
	const snapshotFiles =
		source === "R2" && !inspectionRow.lines
			? await runWithRetries({
					attempts: 2,
					delayMs: 200,
					runAttempt: () =>
						loadPinnedInspection(inspectionId).then((pinned) =>
							readArchivedInspectionFiles(pinned, archivedSelectionHash),
						),
				}).catch((error) => {
					evidencePending = true
					reportError(error, "inspection", { step: "recovery" })
					return new Map<string, string>()
				})
			: new Map<string, string>()
	// Keep the existing card until the archive can improve it.
	if (
		inspectionRow.card &&
		(evidencePending || !checkpoint || (!inspectionRow.lines && !measuredLines && !snapshotFiles.size))
	) {
		return {
			score: inspectionRow.card.score,
			coverage: inspectionRow.card.coverageLabel,
			source: "awaiting archived evidence",
		}
	}

	// Derive candidate identities before taking the Topic lock, independent of stored rows.
	const findingChanges = toInspectionFindingChanges({
		inspection: { id: inspectionId, commitSha, startedAt: inspectionRow.startedAt },
		reports,
		storedFindings: [],
		marksByFindingId: new Map(),
		treePaths: new Set(),
		snapshotFiles,
		recheckResults: {},
		withoutComparison: true,
	})
	return {
		inspectionRow,
		topicId,
		commitSha,
		findingPass,
		reports,
		source,
		snapshotFiles,
		evidencePending,
		findingChanges,
	}
}

// Fence concurrent deployments and removed Topics before loading finding identities.
async function lockInspections(transaction: DbTransaction, topicId: string, ready: ReadyRecovery[]) {
	await transaction.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).for("no key update")
	return transaction
		.select({
			id: inspections.id,
			counts: inspections.findingCounts,
			written: inspections.findingsWrittenAt,
			gaps: inspections.reportGaps,
			usage: inspections.findingUsage,
			readReasons: inspections.readReasons,
			packages: inspections.inspectionPackageChanges,
			metrics: inspections.recoveryMetrics,
		})
		.from(inspections)
		.where(
			and(
				inArray(
					inspections.id,
					ready.map(({ inspectionRow }) => inspectionRow.id),
				),
				eq(inspections.topicId, topicId),
				or(
					...ready.map(({ inspectionRow }) =>
						and(
							eq(inspections.id, inspectionRow.id),
							eq(inspections.status, inspectionRow.status),
							inspectionRow.needsEvidence
								? sql`${inspections.recoveryMetrics}->>'reportEvidencePending'='1'`
								: isNull(inspections.reportCard),
						),
					),
				),
			),
		)
		.orderBy(inspections.id)
		.for("update")
}

// Include every historical match and every identity that can suppress a new insert.
async function loadStoredFindings(transaction: DbTransaction, topicId: string, eligible: ReadyRecovery[]) {
	const ids = eligible.map(({ inspectionRow }) => inspectionRow.id)
	const fingerprints = new Set(
		eligible.flatMap(({ reports, findingChanges }) =>
			[...reports, ...findingChanges.inserts].map((row) => row.fingerprint),
		),
	)
	// Probe both Inspection indexes separately. A combined OR scanned the entire Topic.
	const selectMatches = (filter: SQL) =>
		transaction
			.select({
				id: inspectionFindings.id,
				fingerprint: inspectionFindings.fingerprint,
				lastSeen: inspectionFindings.lastSeenInspectionId,
				first: inspectionFindings.firstInspectionId,
				status: inspectionFindings.status,
				subject: inspectionFindings.subject,
				severity: inspectionFindings.severity,
				findingType: inspectionFindings.findingType,
				isOnHotPath: inspectionFindings.isOnHotPath,
				isNotInspected: inspectionFindings.isNotInspected,
			})
			.from(inspectionFindings)
			.where(and(eq(inspectionFindings.topicId, topicId), filter))
	// UNION returns one copy when several keys identify the same finding.
	const history = selectMatches(inArray(inspectionFindings.firstInspectionId, ids)).union(
		selectMatches(inArray(inspectionFindings.lastSeenInspectionId, ids)),
	)
	return fingerprints.size
		? history.union(selectMatches(inArray(inspectionFindings.fingerprint, [...fingerprints])))
		: history
}

// Reconstruct one Inspection's evidence without changing a later owner's edits.
async function recoverInspectionReport(
	transaction: DbTransaction,
	recovery: ReadyRecovery,
	lockedInspection: LockedInspection,
	storedFindings: StoredFindings,
	previous: FindingIdentity[],
	inserted: FindingIdentity[],
	apply: boolean,
): Promise<ReportRecoveryResult> {
	const {
		inspectionRow,
		topicId,
		commitSha,
		findingPass,
		reports,
		source,
		snapshotFiles,
		evidencePending,
		findingChanges,
	} = recovery
	const { id: inspectionId, kind: inspectionKind } = inspectionRow
	const reportedFingerprints = new Set(reports.map((findingReport) => findingReport.fingerprint))
	const historicalFindings = storedFindings.filter(
		(storedFinding) =>
			(storedFinding.lastSeen === inspectionId || storedFinding.first === inspectionId) &&
			!reportedFingerprints.has(storedFinding.fingerprint),
	)
	if (!historicalFindings.length && !reports.length && !findingPass && source === "none") {
		return { reason: "No saved finding, finding step or matching checkpoint" }
	}

	// Insert only missing identities. Build Fix Prompts from the same fields as live reports.
	const storedFingerprints = new Set([
		...storedFindings.map((storedFinding) => storedFinding.fingerprint),
		...previous.map((row) => row.fingerprint),
	])
	// Rebuild historical counts without applying later dismissals or fixes to the earlier report.
	const writtenFindings = toWrittenInspectionFindings({
		storedFindings: historicalFindings.map((finding) => ({ ...finding, status: "open", isNotInspected: false })),
		changes: findingChanges,
		packageChanges: lockedInspection.packages?.rows,
	})
	const findingUsage = findingPass?.usage ?? lockedInspection.usage
	const inspectedLineCount =
		inspectionRow.lines || countRecoveredInspectionLines(inspectionKind, findingPass, snapshotFiles)

	// Reuse coverage across the grade, Inspection log and report.
	const { unfinishedSubjects, gaps } = recoverInspectionCoverage(
		inspectionRow,
		findingPass,
		findingUsage,
		lockedInspection.gaps,
		(source === "R2" && !inspectedLineCount) ||
			historicalFindings.some(
				(finding) => finding.lastSeen !== inspectionId || finding.status !== "open" || finding.isNotInspected,
			),
	)
	const reportCard = gradeInspection({
		inspectionKind,
		findings: writtenFindings,
		inspectedLineCount: inspectedLineCount,
		fixedCount: lockedInspection.counts?.fixedCount ?? 0,
		isPartial: true,
		gaps,
		usage: findingUsage,
		unfinishedSubjects,
		emptySubjects: findingPass?.applicableSubjects?.emptySubjects,
		subjectsWithInspectionFindingCandidates:
			findingPass?.applicableSubjects &&
			new Set(findingPass.applicableSubjects.subjectsWithInspectionFindingCandidates),
	})

	// Leave original gap evidence intact until the archive is available.
	const savedGaps = toSavedGaps(evidencePending, lockedInspection.gaps, gaps)
	// Filter events with their parent inserts so a newer finding keeps its existing identity.
	const newFindings = findingChanges.inserts
		.filter((newFinding) => !storedFingerprints.has(newFinding.fingerprint))
		.map((newFinding) => ({ ...newFinding, lastSeenAt: inspectionRow.startedAt }))
	const insertedFindingIds = new Set(newFindings.map((newFinding) => newFinding.id))
	const findingEvents = findingChanges.events.filter((event) => insertedFindingIds.has(event.findingId))
	// Commit findings, grade and mail suppression together, leaving the actual charge unchanged.
	if (apply) {
		const recoveredFindingIds = storedFindings
			.filter(
				(finding) =>
					reportedFingerprints.has(finding.fingerprint) ||
					finding.lastSeen === inspectionId ||
					finding.first === inspectionId,
			)
			.map(({ id }) => id)
		recoveredFindingIds.push(
			...previous.filter((row) => reportedFingerprints.has(row.fingerprint)).map((row) => row.id),
		)
		await applyFindingChanges(
			transaction,
			inspectionId,
			topicId,
			commitSha,
			{
				...findingChanges,
				inserts: newFindings,
				events: findingEvents,
			},
			false,
			recoveredFindingIds,
			reports,
		)
		await transaction
			.update(inspections)
			.set({
				...toPartialInspectionFields(true, {
					gaps: savedGaps,
					readReasons: lockedInspection.readReasons,
				}),
				reportCard,
				updatedAt: sql`${inspections.updatedAt}`,
				inspectedLineCount: inspectedLineCount,
				findingUsage: findingUsage,
				status: "succeeded",
				stage: "done",
				failureReason: null,
				emailState: "sent",
				findingsWrittenAt: lockedInspection.written ?? new Date(),
				findingCounts: lockedInspection.counts ?? findingChanges.counts,
				recoveryMetrics: toBackfillMetrics(
					lockedInspection.metrics,
					savedGaps,
					evidencePending,
					inspectionRow.needsEvidence,
				),
			})
			.where(eq(inspections.id, inspectionId))
		inserted.push(...newFindings.map(({ id, fingerprint }) => ({ id, fingerprint })))
	}
	return {
		lines: inspectedLineCount,
		score: reportCard.score,
		coverage: reportCard.coverageLabel,
		source,
		findings: writtenFindings.length,
		inserted: newFindings.length,
	}
}

// Reopen delivery when restored evidence supersedes a report already visible to its owner.
function toBackfillMetrics(
	previous: Record<string, number> | null,
	gaps: InspectionGap[] | null,
	pending: boolean,
	restored: boolean,
): Record<string, number> {
	const metrics: Record<string, number> = {
		...previous,
		reportBackfill: 1,
		reportEvidencePending: Number(pending),
		...Object.fromEntries((gaps ?? []).map((gap) => [`partial_${gap.reason}`, 1])),
	}
	if (restored) {
		// Let a later production migration pick up a cache-only repair.
		delete metrics.reportCacheRefreshed
		delete metrics.reportMediaQueued
		metrics.reportEvidenceRestored = 1
	}
	return metrics
}

// Keep the gap record available for reconstruction after an archive outage.
function toSavedGaps(
	evidencePending: boolean,
	originalGaps: InspectionGap[] | null,
	recoveredGaps: InspectionGap[] | null,
): InspectionGap[] | null {
	return evidencePending ? originalGaps : recoveredGaps
}
