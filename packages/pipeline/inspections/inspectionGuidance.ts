import { FINDING_TYPE_SUBJECTS, isPerformanceControlSubject } from "@carlnotes/contracts/inspections"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import type { InspectionCheckpoint, InspectionRecheckResult } from "./inspectionCheckpoint"
import { findingDecision, recordDecision } from "./inspectionDecisions"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { inspectionWriteQueue } from "./inspectionSubjectPool"
import { type Judgment, judge, remainingGuidanceDollars } from "./judgeInspectionGuidance"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { readServerNames } from "./redactInspectionModelFiles"
import { refreshProofTests } from "./refreshProofTests"
import { supportsExpectedBehavior } from "./securityBehavior"
import { matchCheckedOwnership } from "./securityRepairs"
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
	// keep the last complete baseline if any judgment was skipped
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
			? matchCheckedOwnership(matched, storedFindings, checkpoint.rechecks?.results ?? {}, options.snapshotFiles)
			: matched
	// Resolve package ownership once per pinned selection outside the model read.
	if (options.inspectionKind === "security") {
		const paths = [...reports, ...storedFindings.filter((row) => row.status !== "fixed")]
			.filter((row) => supportsExpectedBehavior(row.findingType))
			.map((row) => row.filePath)
		options = { ...options, testForm: await securityTestForms(options, paths) }
	}
	const stored = new Map(storedFindings.map((row) => [row.fingerprint, row]))
	const excludedFingerprints = await persistMatchedFindings({ checkpointStore, checkpoint, findingReports: reports })
	// Skip completed decisions on recovery.
	const queueCheckpointWrite = inspectionWriteQueue()
	await withInspectionBatch(
		() =>
			runWithConcurrency(reports, 4, async (findingReport) => {
				options.signal?.throwIfAborted()
				if (findingReport.evidenceDigest || checkpoint.unverifiedFingerprints?.includes(findingReport.fingerprint)) {
					return
				}

				// Save a usable fix or retain the verified original when guidance is unavailable.
				const guidanceDecision = await judge(
					options,
					checkpoint,
					findingReport,
					stored.get(findingReport.fingerprint),
					false,
					options.testForm?.(findingReport.filePath),
				)
				await queueCheckpointWrite(async () => {
					applyJudgment(checkpoint, findingReport, guidanceDecision, excludedFingerprints)
					keepServerNames(findingReport, readServerNames(options.snapshotFiles, options.repository))
					await saveJudgment(options, checkpoint, guidanceDecision)
				})
			}),
		remainingGuidanceDollars(checkpoint),
	)
	// A recheck without a fresh report may still have changed the affected code.
	await refreshStoredGuidance(options, checkpoint)
	if (options.inspectionKind === "security") {
		const remaining = (): number => remainingGuidanceDollars(checkpoint)
		await withInspectionBatch(() => refreshProofTests({ options, checkpoint, remaining }), remaining())
	}
	// Only the ordinary finder needs this recheck. Shared reads already judged every structured dispatch.
	if (
		!checkpoint.pass.usage.fileRoute &&
		options.inspectionKind === "performance" &&
		options.unchangedFiles &&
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
			// Preserve an unresolved dispatch as a gap without retrying it on every resume.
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

async function refreshStoredGuidance(
	recheckOptions: RecheckInspectionFindingsOptions,
	checkpoint: NonNullable<Awaited<ReturnType<RecheckInspectionFindingsOptions["checkpointStore"]["read"]>>>,
): Promise<void> {
	// Exclude current matches only after shared verdicts have been reconciled.
	const current = new Set(
		checkpoint.pass.leadDecisions ? checkpoint.pass.findings.map((report) => report.fingerprint) : [],
	)
	// Serialize refreshed guidance with the cost of each decision.
	const queueCheckpointWrite = inspectionWriteQueue()
	await withInspectionBatch(
		() =>
			runWithConcurrency([...recheckOptions.storedFindings], 4, async (inspectionFinding) => {
				recheckOptions.signal?.throwIfAborted()
				// Use only rechecks that survived comparison.
				const recheckResult = checkpoint.rechecks?.results[inspectionFinding.id]
				// Skip a second guidance request when the same confirmed repair just received one.
				if (recheckResult && !current.has(inspectionFinding.fingerprint)) {
					await refreshRecheck(recheckOptions, checkpoint, inspectionFinding, recheckResult, queueCheckpointWrite)
				}
			}),
		remainingGuidanceDollars(checkpoint),
	)
}
