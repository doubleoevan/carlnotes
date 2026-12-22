import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_KINDS, type InspectionGap } from "@carlnotes/contracts/inspections"
import type { InspectionWithoutReadEvidence } from "@carlnotes/db/inspectionMetadata"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { readInspectionStep } from "./inspectionCost"
import { mergeInspectionGaps, type readInspectionProgress } from "./inspectionProgress"
import { countInspectedLines } from "./inspectionReportCard"
import { countPartialReadLines } from "./inspectionSubjectUsage"
import { stoppedInspectionTitle } from "./writeInspectionFindingTitles"

/**
 * Lists subjects without completion evidence, including sessions that never started.
 */
export function unfinishedInspectionSubjects(
	inspectionKind: InspectionKind,
	findingPass?: Pick<InspectionFindingPassCheckpoint, "ending" | "sessions" | "unfinishedSubjects" | "usage">,
	storedUsage?: InspectionFindingUsage | null,
): string[] {
	const unfinished = new Set(findingPass?.unfinishedSubjects)
	if (findingPass?.ending?.status === "finished" || (findingPass?.ending && unfinished.size)) {
		return [...unfinished]
	}
	// Include areas that had no opportunity to open their first file.
	for (const subject of INSPECTION_KINDS[inspectionKind].subjects) {
		const coverage = (findingPass?.usage.bySubject ?? storedUsage?.bySubject)?.[subject]?.coverage
		// Accept the saved session ending when older counters lack a coverage state.
		const isFinished = findingPass?.sessions?.[subject]?.ending?.status === "finished"
		if (!isFinished && coverage !== "read" && coverage !== "noEvidence") {
			unfinished.add(subject)
		}
	}
	return [...unfinished]
}

/**
 * Combines the interruption reason with unfinished work from the saved pass.
 */
export function toInspectionGaps(
	inspectionRow: Partial<
		Pick<InspectionWithoutReadEvidence, "providerPause" | "stopRequestedAt" | "inspectionPackageChanges">
	>,
	progress: Awaited<ReturnType<typeof readInspectionProgress>>,
	gaps: InspectionGap[],
	hasPendingAttempt: boolean,
): InspectionGap[] {
	const findingPass = progress?.pass
	// Include only unfinished areas.
	const reportGaps: InspectionGap[] = [...gaps]
	if (hasPendingAttempt || inspectionRow.providerPause || findingPass?.ending?.status === "refused") {
		reportGaps.push({ reason: "provider" })
	}
	// Separate a Budget stop from incomplete verification.
	const isBudgetExhausted = findingPass?.ending?.status === "stoppedAtBudget"
	if (isBudgetExhausted) {
		reportGaps.push({ reason: "budget" })
	} else if (inspectionRow.stopRequestedAt && !reportGaps.some((reportGap) => reportGap.reason === "stopped")) {
		reportGaps.push({ reason: "stopped" })
	}
	// Identify interrupted baselines before the general fallback.
	if (findingPass?.isIncrementalReadInterrupted) {
		reportGaps.push({ reason: "baseline" })
	}
	// Preserve independent scanner gaps.
	if (findingPass?.isStaticAnalysisIncomplete) {
		reportGaps.push({ reason: "static" })
	}
	// Preserve the original gap reason when only the grading evidence is missing.
	if (findingPass?.unfinishedSubjects?.length) {
		reportGaps.push({ reason: "subject", items: findingPass.unfinishedSubjects })
	}
	// Record an incomplete architecture read even when comparison can proceed.
	if (progress?.architecture?.isArchitectureIncomplete && !isBudgetExhausted) {
		reportGaps.push({ reason: "architecture" })
	}
	// Include missing guidance and package evidence.
	if (progress?.isGuidanceIncomplete && !isBudgetExhausted) {
		reportGaps.push({ reason: "guidance" })
	}
	if (inspectionRow.inspectionPackageChanges?.incomplete) {
		reportGaps.push({ reason: "package" })
	}

	return explainReadEnding(findingPass, reportGaps)
}

// Keep a reason for older partial checkpoints without inventing an unfinished subject.
function explainReadEnding(pass: InspectionFindingPassCheckpoint | undefined, gaps: InspectionGap[]): InspectionGap[] {
	return pass?.ending?.status !== "finished" && !gaps.length ? [{ reason: "error" }] : gaps
}

/**
 * Restores available finding titles when the owner stops a read.
 */
export async function applyStoppedTitles(
	inspectionId: string,
	findingReports: (Parameters<typeof stoppedInspectionTitle>[0] & { fingerprint: string; title?: string })[],
	isStopRequested: boolean,
): Promise<void> {
	if (!isStopRequested) {
		return
	}
	// Prefer titles committed before publication.
	const titleStep = await readInspectionStep<{ titles?: Record<string, string> }>(inspectionId, "findingTitles")
	for (const findingReport of findingReports) {
		findingReport.title = titleStep?.titles?.[findingReport.fingerprint] ?? stoppedInspectionTitle(findingReport)
	}
}

/** Count only lines supported by the restored selection and area progress. */
export function countRecoveredInspectionLines(
	inspectionKind: InspectionKind,
	findingPass: InspectionFindingPassCheckpoint | undefined,
	snapshotFiles: Map<string, string>,
): number {
	if (findingPass?.ending?.status === "finished" && snapshotFiles.size) {
		return countInspectedLines(snapshotFiles, inspectionKind)
	}
	return countPartialReadLines({ inspectionKind, findingBudgetCents: 0 }, findingPass, snapshotFiles) ?? 0
}

/** Combine the historical interruption with the areas that have no completion record. */
export function recoverInspectionCoverage(
	inspectionRow: {
		kind: InspectionKind
		reason: InspectionWithoutReadEvidence["failureReason"]
		status: InspectionWithoutReadEvidence["status"]
	},
	findingPass: InspectionFindingPassCheckpoint | undefined,
	findingUsage: InspectionFindingUsage | null,
	gaps: InspectionGap[] | null,
	isGradingEvidenceMissing: boolean,
): { unfinishedSubjects: string[]; gaps: InspectionGap[] | null } {
	// Report an interrupted legacy read honestly when no per-area completion survived.
	const recoveryGaps: InspectionGap[] = []
	if (!gaps?.length) {
		recoveryGaps.push({
			reason: inspectionRow.reason === "stopped" ? "stopped" : inspectionRow.status === "failed" ? "error" : "subject",
		})
	}
	// Keep explicit evidence of a completed legacy pass.
	const unfinishedSubjects = isGradingEvidenceMissing
		? [...INSPECTION_KINDS[inspectionRow.kind].subjects]
		: unfinishedInspectionSubjects(inspectionRow.kind, findingPass, findingUsage)
	// Record missing historical grading evidence alongside the interrupted areas.
	if (isGradingEvidenceMissing) {
		recoveryGaps.push({ reason: "error" })
	}
	if (unfinishedSubjects.length) {
		recoveryGaps.push({ reason: "subject", items: unfinishedSubjects })
	}
	return { unfinishedSubjects, gaps: mergeInspectionGaps(gaps, recoveryGaps) }
}
