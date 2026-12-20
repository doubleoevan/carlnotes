// Restore the December reports under the same Topic lock as a live comparison.
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"

import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm"
import { gradeInspection } from "./compareInspectionFindings"
import { toInspectionFindingChanges } from "./inspectionFindingChanges"
import { toWrittenInspectionFindings } from "./inspectionReportCard"
import { countRecoveredInspectionLines, recoverInspectionCoverage } from "./inspectionReportCoverage"
import { readArchivedInspectionFiles } from "./inspectionSnapshot"
import { loadPinnedInspection } from "./pinnedInspection"
import { recoverInspectionEvidence } from "./recoverInspectionEvidence"
import { applyFindingChanges, restoreInspectionChapters, toPartialInspectionFields } from "./writeInspectionComparison"

const shouldApplyChanges = Bun.argv.includes("--apply")
const shouldQueueProductionMedia = Bun.env.DOPPLER_CONFIG === "prd" && Bun.argv.includes("--media")
const refreshedTopicIds = new Set<string>()
const needsEvidence = sql`${inspections.recoveryMetrics}->>'reportEvidencePending'='1'`
const needsDeliveryOrEvidence = and(
	sql`${inspections.recoveryMetrics}->>'reportBackfill'='1'`,
	or(
		needsEvidence,
		isNull(sql`${inspections.recoveryMetrics}->>'reportCacheRefreshed'`),
		shouldQueueProductionMedia ? isNull(sql`${inspections.recoveryMetrics}->>'reportMediaQueued'`) : undefined,
	),
)

// Retry only missing reports and backfills with pending evidence or delivery.
const inspectionRows = await db
	.select({
		id: inspections.id,
		topicId: inspections.topicId,
		commitSha: inspections.commitSha,
		startedAt: inspections.startedAt,
		kind: inspections.inspectionKind,
		status: inspections.status,
		reason: inspections.failureReason,
		card: inspections.reportCard,
		needsEvidence: sql<boolean>`coalesce(${needsEvidence}, false)`,
		cost: inspections.cost,
		customerCents: inspections.customerModelCents,
		lines: inspections.inspectedLineCount,
	})
	.from(inspections)
	.where(
		and(
			gte(inspections.startedAt, new Date("2026-12-01T00:00:00Z")),
			lt(inspections.startedAt, new Date("2026-12-19T00:00:00Z")),
			inArray(inspections.status, ["succeeded", "failed"]),
			or(isNull(inspections.reportCard), needsDeliveryOrEvidence),
		),
	)
	.orderBy(desc(sql`${inspections.id} like 'd00927a4%'`), desc(inspections.startedAt))

// Keep a failed object read or recording independent of every other Topic.
let errorCount = 0
for (const inspectionRow of inspectionRows) {
	const { id, kind, status, topicId, commitSha } = inspectionRow
	const actualDollars = Number(inspectionRow.cost) + inspectionRow.customerCents / 100
	// Recover only pinned Topics.
	try {
		const recoveryResult =
			topicId && commitSha
				? await recoverInspectionReport(inspectionRow, topicId, commitSha)
				: { reason: "Topic deleted or commit not pinned" }
		// Refresh delivery independently of the transaction.
		const mediaStatus =
			"score" in recoveryResult && topicId ? await queueRecoveredReportDelivery(id, topicId) : undefined
		console.log(JSON.stringify({ id, kind, status, cost: actualDollars, ...recoveryResult, media: mediaStatus }))
	} catch (error) {
		// Exclude paths and credentials from deployment logs.
		errorCount++
		console.error(
			JSON.stringify({
				id,
				kind,
				status,
				cost: actualDollars,
				error: error instanceof Error ? error.name : "unknown",
				code: (error as { cause?: { code?: string } }).cause?.code,
			}),
		)
	}
}
process.exit(errorCount ? 1 : 0)

type ReportRecoveryResult =
	| { reason: string }
	| { score: number | null; coverage?: string; findings?: number; source: string; inserted?: number }

/** Reconstruct only this Inspection's evidence and leave later owner edits untouched. */
async function recoverInspectionReport(
	inspectionRow: (typeof inspectionRows)[number],
	topicId: string,
	commitSha: string,
): Promise<ReportRecoveryResult> {
	const { id: inspectionId, kind: inspectionKind } = inspectionRow
	if (inspectionRow.card && !inspectionRow.needsEvidence) {
		// Restore missing chapter evidence before queuing a previously recovered report.
		if (shouldApplyChanges && shouldQueueProductionMedia) {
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
	// Restore the line denominator from the archived selection.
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
	if (inspectionRow.card && (evidencePending || !checkpoint || (!inspectionRow.lines && !snapshotFiles.size))) {
		return {
			score: inspectionRow.card.score,
			coverage: inspectionRow.card.coverageLabel,
			source: "awaiting archived evidence",
		}
	}
	const recoveryCondition = inspectionRow.needsEvidence ? needsEvidence : isNull(inspections.reportCard)
	return db.transaction(async (transaction) => {
		// Fence a concurrent deployment or a removed Topic.
		await transaction.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).for("no key update")
		const [lockedInspection] = await transaction
			.select({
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
					eq(inspections.id, inspectionId),
					eq(inspections.topicId, topicId),
					eq(inspections.status, inspectionRow.status),
					recoveryCondition,
				),
			)
			.for("update")
		if (!lockedInspection) {
			return { reason: "already published or superseded" }
		}

		// Preserve the later lifecycle of an issue found by an earlier Inspection.
		const storedFindings = await transaction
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
			.where(eq(inspectionFindings.topicId, topicId))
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
		const storedFingerprints = new Set(storedFindings.map((storedFinding) => storedFinding.fingerprint))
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
		if (shouldApplyChanges) {
			const recoveredFindingIds = storedFindings
				.filter(
					(finding) =>
						reportedFingerprints.has(finding.fingerprint) ||
						finding.lastSeen === inspectionId ||
						finding.first === inspectionId,
				)
				.map(({ id }) => id)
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
		}
		return {
			lines: inspectedLineCount,
			score: reportCard.score,
			coverage: reportCard.coverageLabel,
			source,
			findings: writtenFindings.length,
			inserted: newFindings.length,
		}
	})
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

// Check delivery on retries too, including a crash between the report transaction and the Temporal start.
async function queueRecoveredReportDelivery(inspectionId: string, topicId: string): Promise<string> {
	if (!shouldApplyChanges) {
		return "preview"
	}
	// Refresh each affected Topic once and retry failures on the next migration.
	if (!refreshedTopicIds.has(topicId)) {
		await clearStatusReads("inspection", topicId)
		await clearVisitorPagesOfTopic(topicId)
		refreshedTopicIds.add(topicId)
	}
	// Let only a worker that understands stored narration submit the production jobs.
	await db.transaction(async (transaction) => {
		// Track queue submission independently so a cache-only repair remains eligible.
		const refreshed = shouldQueueProductionMedia
			? { reportCacheRefreshed: 1, reportMediaQueued: 1 }
			: { reportCacheRefreshed: 1 }
		const [delivery] = await transaction
			.update(inspections)
			.set({
				recoveryMetrics: sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || ${JSON.stringify(refreshed)}::jsonb`,
				updatedAt: sql`${inspections.updatedAt}`,
			})
			.where(and(eq(inspections.id, inspectionId), eq(inspections.topicId, topicId)))
			.returning({ metrics: inspections.recoveryMetrics })
		// A repaired report replaces the playable edition. A first delivery fills only missing media.
		if (shouldQueueProductionMedia && delivery) {
			const replaceInterim = delivery.metrics?.reportEvidenceRestored === 1
			const stepKey = replaceInterim ? "interrupted-report" : "report-media-pending"
			// Give the updated worker exclusive responsibility for recording.
			await transaction
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey, revision: 0, payload: { replaceInterim } })
				.onConflictDoUpdate({
					target: [inspectionSteps.inspectionId, inspectionSteps.stepKey],
					set: { payload: { replaceInterim } },
				})
		}
	})
	return shouldQueueProductionMedia ? "pending worker sweep" : "skipped"
}
