import type { InspectionKind } from "@carlnotes/contracts/enums"
import { FINDING_TYPE_SUBJECTS, isPerformanceControlSubject } from "@carlnotes/contracts/inspections"
import { withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { fetchPromptTemplate, type PromptName } from "@carlnotes/models/prompts/fetch"
import { loadPerformanceControlsBlock, loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionCheckpoint, InspectionRecheckResult } from "./inspectionCheckpoint"
import {
	findingDecision,
	type InspectionDecision,
	judgeContradiction,
	recordDecision,
	rejectionEvidence,
} from "./inspectionDecisions"
import { matchStoredInspectionFindings } from "./inspectionFindingFingerprint"
import {
	currentGuidanceEvidence,
	type InspectionGuidanceInput,
	readSnapshotEvidence,
} from "./inspectionGuidanceEvidence"
import { inspectionWriteQueue } from "./inspectionSubjectPool"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { readServerNames, redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { findFileSecretValues, redactInspectionSecretValues } from "./secretValues"
import { keepServerNames } from "./serverPlaceholders"
import { unreportedWorkerDispatches, verifyWorkerDispatch, workerAssessment } from "./workerDispatchRechecks"

// the guidance prompt of a kind with its own, and Performance's for the rest
const GUIDANCE_PROMPT_NAMES: Partial<Record<InspectionKind, PromptName>> = {
	quality: "prepare-quality-guidance",
	security: "prepare-security-guidance",
}
type Judgment = {
	decision?: InspectionDecision
	assessment?: z.infer<typeof workerAssessment>
	failure?: string
	confirmed: boolean | null
	guidance: string
	digest: string
	dollars: number
}
const outputSchema = z.object({ confirmed: z.boolean(), guidance: z.string().max(12000), ...rejectionEvidence })
const dispatchSchema = outputSchema.extend({ assessment: workerAssessment })

// A retained digest belongs to this owner's stored inspectionGuidanceInput. Never cache by source hash across repositories.
async function judge(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	inspectionGuidanceInput: InspectionGuidanceInput,
	priorInspectionGuidanceInput?: InspectionGuidanceInput,
	shouldAssessDispatch = false,
): Promise<Judgment> {
	const { snapshotFiles, signal, inspectionKind, litellmApiKey, pinnedInspection, repository } = options
	const snapshotEvidence = await readSnapshotEvidence({ snapshotFiles, inspectionKind, signal, pinnedInspection })
	const guidanceEvidence = currentGuidanceEvidence(snapshotEvidence, inspectionGuidanceInput)
	const { digest: evidenceDigest, quotedControlPaths } = guidanceEvidence
	// A removed supporting file can invalidate both a decision and the proposed fix.
	if (
		inspectionKind === "performance" &&
		inspectionGuidanceInput.qualityEvidence?.sites.some(({ path }) => !snapshotFiles.has(path))
	) {
		return { confirmed: null, guidance: "", digest: evidenceDigest, dollars: 0 }
	}
	const saved = [inspectionGuidanceInput, priorInspectionGuidanceInput].find(
		(inspectionFinding) => inspectionFinding?.evidenceDigest === evidenceDigest && inspectionFinding.fixGuidance,
	)
	if (saved?.fixGuidance) {
		return { confirmed: true, guidance: saved.fixGuidance, digest: evidenceDigest, dollars: 0 }
	}
	// Reusing signed-off guidance needs no model allowance, even at the recheck limit.
	if (remainingGuidanceDollars(checkpoint) <= 0) {
		return { confirmed: null, guidance: "", digest: evidenceDigest, dollars: 0 }
	}

	// Send only the cited evidence and proposed mechanism, fenced as repository data.
	const { filePath, symbolName, mechanism, findingType } = inspectionGuidanceInput
	const [{ template: promptTemplate }, performanceControlsBlock, fixGuidanceBlock] = await Promise.all([
		fetchPromptTemplate(GUIDANCE_PROMPT_NAMES[inspectionKind] ?? "prepare-inspection-guidance"),
		loadPerformanceControlsBlock(inspectionKind),
		loadPromptFragment("inspection-fix-guidance"),
	])
	const maskedSnapshotFiles = redactInspectionModelFiles({
		inspectionKind,
		selectionFiles: snapshotFiles,
		snapshotFiles,
		repository,
	})
	const { lines, dependencies, inspectionGuidanceEvidence, excerpts } =
		maskedSnapshotFiles === snapshotFiles
			? guidanceEvidence
			: currentGuidanceEvidence({ ...snapshotEvidence, snapshotFiles: maskedSnapshotFiles }, inspectionGuidanceInput)
	const prompt = writePrompt(
		promptTemplate,
		{
			evidence: JSON.stringify({
				filePath,
				symbolName,
				mechanism,
				findingType,
				lines,
				dependencies,
				inspectionGuidanceEvidence,
			}),
		},
		{ performanceControlsBlock, fixGuidanceBlock },
	)
	const call = await withFindingDecision(inspectionKind, "guidance", () =>
		sendSchemaLockedInspectionCall({
			canSkipFailedInspectionRequest: true,
			pauseOnOutage: !!options.checkpointStore.flush,
			inspectionKind,
			litellmApiKey,
			role: "inspection",
			prompt,
			outputSchema: shouldAssessDispatch ? dispatchSchema : outputSchema,
			signal,
		}),
	)
	// keep the existing report and explain why a provider-bound judgment could not run
	if (call.unavailableReason) {
		return {
			decision: findingDecision(inspectionGuidanceInput, "guidance", "unresolved", call.unavailableReason),
			failure: call.unavailableReason,
			confirmed: null,
			guidance: "",
			digest: evidenceDigest,
			dollars: call.dollars,
		}
	}
	// Guidance keeps no secret value of a file its evidence quotes
	const preparedGuidance = call.output?.guidance.trim() ?? ""
	const evidencePaths = [
		filePath,
		...quotedControlPaths,
		...dependencies.map(({ path: dependencyPath }) => dependencyPath),
	]
	const secretValues = toEvidenceSecretValues(snapshotFiles, evidencePaths, inspectionGuidanceInput)
	// Never treat an unconfirmed static hint as a previously verified finding.
	const decision =
		call.output?.confirmed === false
			? judgeContradiction({
					finding: inspectionGuidanceInput,
					stage: "guidance",
					output: call.output,
					snapshotFiles: maskedSnapshotFiles,
					lines,
					excerpts,
					secretValues,
				})
			: undefined
	if (decision && shouldAssessDispatch) {
		decision.outcome = "rejected"
	}
	return {
		decision,
		failure: call.outputIssues.map((issue) => issue.path.join(".")).join(",") || call.stopReason || "missing output",
		assessment: shouldAssessDispatch && call.output ? dispatchSchema.parse(call.output).assessment : undefined,
		confirmed: call.output?.confirmed ?? null,
		guidance: redactInspectionSecretValues(inspectionKind, preparedGuidance, secretValues),
		digest: evidenceDigest,
		dollars: call.dollars,
	}
}

// Protect saved guidance even when it repeats a value outside its original assignment.
function toEvidenceSecretValues(
	snapshotFiles: Map<string, string>,
	evidencePaths: string[],
	inspectionGuidanceInput: InspectionGuidanceInput,
): string[] {
	const citedPaths = (inspectionGuidanceInput.qualityEvidence?.sites ?? []).map(({ path: citedPath }) => citedPath)
	return findFileSecretValues(snapshotFiles, [...evidencePaths, ...citedPaths])
}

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
	checkpoint.guidanceDollars = (checkpoint.guidanceDollars ?? 0) + judgment.dollars
	await options.checkpointStore.write(checkpoint, judgment.dollars)
}

// Deduct committed work before reserving the next batch.
function remainingGuidanceDollars(checkpoint: InspectionCheckpoint): number {
	const available = checkpoint.architecture?.sharedLimitDollars ?? 0
	// Keep the original allowance across retries.
	return (
		available -
		(checkpoint.guidanceDollars ?? 0) -
		(checkpoint.architecture?.dollars ?? 0) -
		(checkpoint.rechecks?.spentDollars ?? 0)
	)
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
	const judgment = await judge(options, checkpoint, finding)
	await queueCheckpointWrite(async () => {
		if (judgment.confirmed && judgment.guidance) {
			// Save confirmed guidance with its evidence digest.
			result.fixGuidance = judgment.guidance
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
	const reports = matchStoredInspectionFindings({ storedFindings, reports: checkpoint.pass.findings })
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
				const guidanceDecision = await judge(options, checkpoint, findingReport, stored.get(findingReport.fingerprint))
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
	// Recheck selected, unreported dispatches only after the existing issues had their normal allowance.
	if (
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
	// Serialize refreshed guidance with the cost of each decision.
	const queueCheckpointWrite = inspectionWriteQueue()
	await withInspectionBatch(
		() =>
			runWithConcurrency([...recheckOptions.storedFindings], 4, async (inspectionFinding) => {
				recheckOptions.signal?.throwIfAborted()
				// Use only rechecks that survived comparison.
				const recheckResult = checkpoint.rechecks?.results[inspectionFinding.id]
				if (recheckResult) {
					await refreshRecheck(recheckOptions, checkpoint, inspectionFinding, recheckResult, queueCheckpointWrite)
				}
			}),
		remainingGuidanceDollars(checkpoint),
	)
}
