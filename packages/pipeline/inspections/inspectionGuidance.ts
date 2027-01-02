import { toChunks } from "@carlnotes/contracts/arrays"
import { FINDING_TYPE_SUBJECTS, isPerformanceControlSubject } from "@carlnotes/contracts/inspections"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { MAX_PARALLEL_CHECKS, toCheckOrder } from "./inspectionCheckOrder"
import type { InspectionCheckpoint, InspectionRecheckResult } from "./inspectionCheckpoint"
import { findingDecision, recordDecision } from "./inspectionDecisions"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { RECHECK_PAGE_SIZE, type RecheckCandidate, readRecheckPage, recheckPages } from "./inspectionRecheckPages"
import { inspectionWriteQueue } from "./inspectionSubjectPool"
import { type Judgment, judge, remainingGuidanceDollars } from "./judgeInspectionGuidance"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { readServerNames } from "./redactInspectionModelFiles"
import { refreshProofTests } from "./refreshProofTests"
import { supportsExpectedBehavior } from "./securityBehavior"
import { matchCheckedOwnership, sameCheckedLookup } from "./securityRepairs"
import { securityTestForms } from "./securityTestForms"
import { keepServerNames } from "./serverPlaceholders"
import { unreportedWorkerDispatches, verifyWorkerDispatch } from "./workerDispatchRechecks"

// save the charge even when a response cannot confirm this finding
async function saveJudgment(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	judgment: Judgment,
): Promise<void> {
	// Save the decision and its charge in the same serialized write.
	if (judgment.decision) {
		recordDecision(checkpoint.pass, judgment.decision)
	}
	// leave the report partial if any judgment was skipped
	if (judgment.confirmed === null || (judgment.confirmed && !judgment.guidance)) {
		checkpoint.isGuidanceIncomplete = true
		if (judgment.failure) {
			reportError(new Error(`Incomplete guidance response (${judgment.failure})`), "inspection")
		}
	}

	// Flush skipped judgments together after the last dispatch. Persist each paid result immediately.
	if (judgment.confirmed === null && judgment.dollars === 0) {
		return
	}
	// Include one guidance charge per surviving repair in the price learned for this route.
	const { usage } = checkpoint.pass
	if (usage.fileRoute) {
		usage.analysisMicros = (usage.analysisMicros ?? 0) + Math.round(judgment.dollars * 1e6)
	}
	checkpoint.guidanceDollars = (checkpoint.guidanceDollars ?? 0) + judgment.dollars
	await options.checkpointStore.write(checkpoint, judgment.dollars)
}

// refresh the guidance of a present recheck result that has none yet
async function refreshRecheck(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	finding: RecheckableInspectionFinding,
	result: InspectionRecheckResult,
	queueCheckpointWrite: ReturnType<typeof inspectionWriteQueue>,
): Promise<void> {
	// An incomplete or disputed recheck cannot reopen a marked fix.
	const subject = FINDING_TYPE_SUBJECTS[finding.findingType]
	const discardRecheckResult = (): void => {
		// clear the saved recheck
		if (checkpoint.rechecks) {
			delete checkpoint.rechecks.results[finding.id]
		}
		checkpoint.isGuidanceIncomplete = true
	}
	// discard a truncated performance result
	if (result.isCut && isPerformanceControlSubject(subject)) {
		recordDecision(
			checkpoint.pass,
			findingDecision(
				finding,
				"recheck",
				"unresolved",
				"The recheck cut off the evidence before the control could be verified.",
			),
		)
		discardRecheckResult()
		await queueCheckpointWrite(() => options.checkpointStore.write(checkpoint, 0))
		return
	}
	// check the mechanism status
	if (result.mechanismStatus !== "present" || result.isCut || result.evidenceDigest) {
		return
	}

	// keep confirmed guidance with its digest
	const judgment = await judge(options, checkpoint, finding, undefined, false, options.testForm?.(finding.filePath))
	await queueCheckpointWrite(async () => {
		if (judgment.confirmed && judgment.guidance) {
			// Save confirmed guidance with its evidence digest.
			result.fixGuidance = judgment.guidance
			result.securityProof = judgment.securityProof
			result.evidenceDigest = judgment.digest
			keepServerNames(result, readServerNames(options.snapshotFiles, options.repository))
		} else if (
			judgment.decision?.contradiction ||
			(isPerformanceControlSubject(subject) && (finding.status === "fixedUnverified" || judgment.confirmed === null))
		) {
			// Leave a marked fix unverified if the recheck and guidance disagree.
			if (judgment.decision) {
				judgment.decision.outcome = "unresolved"
			}
			discardRecheckResult()
		}
		await saveJudgment(options, checkpoint, judgment)
	})
}

/**
 * Confirms new reports at xhigh effort and refreshes existing guidance only if the evidence changes.
 */
export async function prepareInspectionGuidance(options: RecheckInspectionFindingsOptions): Promise<void> {
	// Tech Stack keeps the verified fix from its finder and skips model-generated guidance.
	if (options.inspectionKind === "upgrades") {
		return
	}
	const { storedFindings, checkpointStore } = options
	const checkpoint = await checkpointStore.read()
	if (!checkpoint?.architecture) {
		throw new Error("Missing inspection evidence")
	}

	// judge each new report, matched to its stored row
	const matched = matchStoredInspectionFindings({ storedFindings, reports: checkpoint.pass.findings })
	const reports =
		checkpoint.pass.leadDecisions && options.inspectionKind === "security"
			? await matchStoredOwnership(matched, options, checkpoint)
			: matched
	// Resolve package ownership once per pinned selection outside the model read.
	if (options.inspectionKind === "security") {
		const paths = [...reports, ...storedFindings.filter((row) => row.status !== "fixed")]
			.filter((row) => supportsExpectedBehavior(row.findingType))
			.map((row) => row.filePath)
		options = { ...options, testForm: await securityTestForms(options, paths) }
	}
	// Check every finding, then the changed tests of the fixed Security findings.
	const excludedFingerprints = await persistMatchedFindings({ checkpointStore, checkpoint, findingReports: reports })
	await makeSecondChecks(options, checkpoint, excludedFingerprints)
	if (options.inspectionKind === "security") {
		const remaining = (): number => remainingGuidanceDollars(checkpoint)
		await withInspectionBatch(() => refreshProofTests({ options, checkpoint, remaining }), remaining())
	}
	// Only the ordinary finder needs this recheck. Shared reads already judged every structured dispatch.
	if (
		!checkpoint.pass.usage.fileRoute &&
		options.inspectionKind === "performance" &&
		options.fileChanges &&
		checkpoint.pass.ending?.status === "finished" &&
		checkpoint.pass.scopePathsBySubject?.capacityAndDeploys?.length
	) {
		// Reserve only the allowance left after refreshing existing findings.
		await withInspectionBatch(() => checkWorkerDispatches(options, checkpoint), remainingGuidanceDollars(checkpoint))
	}
	// Keep all skipped decisions and exclusions, even if the last dispatch had no allowance.
	if (checkpoint.isGuidanceIncomplete) {
		await checkpointStore.write(checkpoint, 0)
	}
}

// Restrict the earlier ownership evidence to rechecked lookups with a surviving result.
async function matchStoredOwnership(
	reports: InspectionCheckpoint["pass"]["findings"],
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
) {
	if (!reports.some((report) => report.findingType === "missingAuthorization" && !report.evidenceDigest)) {
		return reports
	}
	// Select only findings with completed rechecks.
	const results = checkpoint.rechecks?.results ?? {}
	const eligible = options.storedFindings.filter(
		(row) =>
			row.findingType === "insecureDirectObjectReference" &&
			results[row.id]?.mechanismStatus === "present" &&
			!results[row.id]?.isCut,
	)
	// Preserve ambiguous matches across pages without retaining unrelated evidence.
	const matches: RecheckableInspectionFinding[] = []
	for await (const page of recheckPages(eligible, options.signal)) {
		matches.push(
			...page.filter((row) =>
				reports.some((report) => report.findingType === "missingAuthorization" && sameCheckedLookup(row, report)),
			),
		)
	}
	// Apply the existing uniqueness check across all pages.
	return matchCheckedOwnership(reports, matches, results, options.snapshotFiles)
}

// Make every second check in one queue, so that a small allowance never leaves out a critical finding. A new finding
// goes before a stored one of the same order, and a rechecked one goes by the severity that its recheck found.
async function makeSecondChecks(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	excludedFingerprints: string[],
): Promise<void> {
	const { storedFindings } = options
	const reports = checkpoint.pass.findings
	const storedFindingsByFingerprint = new Map(storedFindings.map((row) => [row.fingerprint, row]))
	// Serialize each decision with its charge.
	const queueCheckpointWrite = inspectionWriteQueue()
	const checkReport = async (
		findingReport: (typeof reports)[number],
		stored?: RecheckableInspectionFinding,
	): Promise<void> => {
		// Skip completed decisions on recovery.
		if (findingReport.evidenceDigest || checkpoint.unverifiedFingerprints?.includes(findingReport.fingerprint)) {
			return
		}

		// Save a usable fix or retain the verified original when guidance is unavailable.
		const guidanceDecision = await judge(
			options,
			checkpoint,
			findingReport,
			stored,
			false,
			options.testForm?.(findingReport.filePath),
		)
		await queueCheckpointWrite(async () => {
			applyJudgment(checkpoint, findingReport, guidanceDecision, excludedFingerprints)
			keepServerNames(findingReport, readServerNames(options.snapshotFiles, options.repository))
			await saveJudgment(options, checkpoint, guidanceDecision)
		})
	}
	// A recheck without a fresh report may still have changed the affected code.
	const checkStoredFinding = async (inspectionFinding: RecheckableInspectionFinding): Promise<void> => {
		const recheckResult = checkpoint.rechecks?.results[inspectionFinding.id]
		if (recheckResult) {
			await refreshRecheck(options, checkpoint, inspectionFinding, recheckResult, queueCheckpointWrite)
		}
	}
	// Let a stored finding that a shared read reported again wait for the verdict on its report. A confirmed report
	// already has the guidance of its repair.
	const reportedFingerprints = new Set(checkpoint.pass.leadDecisions ? reports.map((row) => row.fingerprint) : [])
	const checkReportThenStoredFinding = async (
		findingReport: (typeof reports)[number],
		storedFinding?: RecheckableInspectionFinding,
	): Promise<void> => {
		await checkReport(findingReport, storedFinding)

		// check the stored finding only if its report was rejected
		const { fingerprint } = findingReport
		const isReportKept = checkpoint.pass.findings.some((report) => report.fingerprint === fingerprint)
		if (storedFinding && reportedFingerprints.has(fingerprint) && !isReportKept) {
			await checkStoredFinding(storedFinding)
		}
	}

	// Put both in one order.
	const orderedChecks = [
		...reports.map((report) => {
			const stored = storedFindingsByFingerprint.get(report.fingerprint)
			return { report, stored, checkOrder: toCheckOrder(report.severity, stored) }
		}),
		// A stored finding without a result has no guidance to refresh.
		...storedFindings
			.filter((row) => !reportedFingerprints.has(row.fingerprint) && checkpoint.rechecks?.results[row.id])
			.map((stored) => ({
				report: undefined,
				stored,
				checkOrder: toCheckOrder(checkpoint.rechecks?.results[stored.id]?.severity ?? stored.severity, stored),
			})),
	].toSorted((firstCheck, secondCheck) => firstCheck.checkOrder - secondCheck.checkOrder)
	// Load each page after ordering reports and stored findings together.
	await withInspectionBatch(async () => {
		for (const page of toChunks(orderedChecks, RECHECK_PAGE_SIZE)) {
			options.signal?.throwIfAborted()
			const candidates: RecheckCandidate[] = page.flatMap((check) => check.stored ?? [])
			const details = await readRecheckPage(candidates)
			const byId = new Map(details.map((row) => [row.id, row]))
			// Share the allowance and serialize checkpoints across every page.
			await runWithConcurrency(page, MAX_PARALLEL_CHECKS, async ({ report, stored }) => {
				options.signal?.throwIfAborted()
				// Pair each report with its original finding when available.
				const finding = stored && byId.get(stored.id)
				if (report) {
					await checkReportThenStoredFinding(report, finding)
				} else if (finding) {
					// Refresh the stored result without a new report.
					await checkStoredFinding(finding)
				}
			})
		}
	}, remainingGuidanceDollars(checkpoint))
}

// Preserve the original verified fix unless the judgment disproves it at a pinned location.
function applyJudgment(
	checkpoint: InspectionCheckpoint,
	report: InspectionCheckpoint["pass"]["findings"][number],
	judgment: Judgment,
	excluded: string[],
): void {
	if (judgment.confirmed && judgment.guidance) {
		report.fixGuidance = judgment.guidance
		report.securityProof = judgment.securityProof
		report.evidenceDigest = judgment.digest
		return
	}
	// A doubt alone can never change the membership of the report.
	if (judgment.decision?.contradiction) {
		excluded.push(report.fingerprint)
		checkpoint.pass.findings = checkpoint.pass.findings.filter((finding) => finding !== report)
		return
	}
	// Preserve an incomplete response separately from a completed judgment without a contradiction.
	if (!judgment.decision) {
		judgment.decision = findingDecision(
			report,
			"guidance",
			"retained",
			"No usable guidance was returned. The verified fix remains available.",
		)
	}
	if (judgment.dollars || judgment.confirmed === false) {
		checkpoint.unverifiedFingerprints ??= []
		checkpoint.unverifiedFingerprints.push(report.fingerprint)
	}
}

async function checkWorkerDispatches(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
): Promise<void> {
	const evidence = await readSnapshotEvidence(options)
	const candidates = unreportedWorkerDispatches(checkpoint, evidence, options.storedFindings)
	for (const candidate of candidates) {
		options.signal?.throwIfAborted()
		// Stop at the same shared allowance, preserving other confirmed findings.
		if (remainingGuidanceDollars(checkpoint) <= 0) {
			checkpoint.isGuidanceIncomplete = true
			break
		}
		// Require the same independent judgment as a new report.
		const judgment = await judge(options, checkpoint, candidate, undefined, true)
		const finding =
			judgment.confirmed && judgment.guidance && judgment.assessment
				? verifyWorkerDispatch(evidence, candidate, judgment.assessment, judgment.guidance, (decision) => {
						// save the verification rejection and charge with the decision
						judgment.decision = decision
					})
				: undefined
		// Commit the decision and its charge together. An unanswered candidate remains unpublished.
		if (finding) {
			const findingWithGuidance = { ...finding, fixGuidance: judgment.guidance, evidenceDigest: judgment.digest }
			keepServerNames(findingWithGuidance, readServerNames(options.snapshotFiles, options.repository))
			checkpoint.pass.findings.push(findingWithGuidance)
		} else if (judgment.confirmed === false || judgment.decision?.outcome === "rejected") {
			checkpoint.excludedFindingFingerprints ??= []
			checkpoint.excludedFindingFingerprints.push(candidate.fingerprint)
		} else {
			// Preserve an unresolved dispatch as a gap without retrying it in every attempt.
			checkpoint.isGuidanceIncomplete = true
			checkpoint.unverifiedFingerprints ??= []
			checkpoint.unverifiedFingerprints.push(candidate.fingerprint)
		}
		await saveJudgment(options, checkpoint, judgment)
	}
}

type PersistMatchedFindingsOptions = {
	checkpointStore: RecheckInspectionFindingsOptions["checkpointStore"]
	checkpoint: InspectionCheckpoint
	findingReports: InspectionCheckpoint["pass"]["findings"]
}

async function persistMatchedFindings({
	checkpointStore,
	checkpoint,
	findingReports,
}: PersistMatchedFindingsOptions): Promise<string[]> {
	// Retire the original identity whenever matching keeps the Topic's existing fingerprint.
	const excludedFingerprints = new Set(checkpoint.excludedFindingFingerprints)
	for (const [reportIndex, originalReport] of checkpoint.pass.findings.entries()) {
		if (findingReports[reportIndex]?.fingerprint !== originalReport.fingerprint) {
			excludedFingerprints.add(originalReport.fingerprint)
		}
	}
	// Persist a replacement even when every judgment is already complete.
	const previousExclusionCount = checkpoint.excludedFindingFingerprints?.length ?? 0
	checkpoint.pass.findings = findingReports
	checkpoint.excludedFindingFingerprints = [...excludedFingerprints]
	if (excludedFingerprints.size > previousExclusionCount) {
		await checkpointStore.write(checkpoint, 0)
	}
	return checkpoint.excludedFindingFingerprints
}
