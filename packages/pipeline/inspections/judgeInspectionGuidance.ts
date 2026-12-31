import type { InspectionKind } from "@carlnotes/contracts/enums"
import { expectedBehavior, type SecurityProof, type TestForm } from "@carlnotes/contracts/securityProof"
import { withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { fetchPromptTemplate, type PromptName } from "@carlnotes/models/prompts/fetch"
import {
	loadPerformanceControlsBlock,
	loadPromptFragment,
	loadSecurityConductBlock,
} from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { z } from "zod"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { findingDecision, type InspectionDecision, judgeContradiction, rejectionEvidence } from "./inspectionDecisions"
import {
	currentGuidanceEvidence,
	type InspectionGuidanceInput,
	readSnapshotEvidence,
} from "./inspectionGuidanceEvidence"
import type { RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { findFileSecretValues, redactInspectionSecretValues } from "./secretValues"
import {
	currentProof,
	SECURITY_GUIDANCE_VERSION,
	supportsExpectedBehavior,
	validateExpectedBehavior,
} from "./securityBehavior"
import { workerAssessment } from "./workerDispatchRechecks"

// the guidance prompt of a kind with its own, and Performance's for the rest
const GUIDANCE_PROMPT_NAMES: Partial<Record<InspectionKind, PromptName>> = {
	quality: "prepare-quality-guidance",
	security: "prepare-security-guidance",
}
export type Judgment = {
	securityProof?: SecurityProof | null
	decision?: InspectionDecision
	assessment?: z.infer<typeof workerAssessment>
	failure?: string
	confirmed: boolean | null
	guidance: string
	digest: string
	dollars: number
}
const outputSchema = z.object({ confirmed: z.boolean(), guidance: z.string().max(12000), ...rejectionEvidence })
const securityOutput = outputSchema.extend({ expectedBehavior: expectedBehavior.nullable().catch(null) })
const dispatchSchema = outputSchema.extend({ assessment: workerAssessment })

// A retained digest belongs to this owner's stored inspectionGuidanceInput. Never cache by source hash across repositories.
export async function judge(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	inspectionGuidanceInput: InspectionGuidanceInput,
	priorInspectionGuidanceInput?: InspectionGuidanceInput,
	shouldAssessDispatch = false,
	form: TestForm = "testCases",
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
	const { eligible, isEnrichment, reuse, skippedJudgment, cached } = priorJudgment(
		inspectionKind,
		inspectionGuidanceInput,
		priorInspectionGuidanceInput,
		evidenceDigest,
		form,
		checkpoint,
	)
	if (cached) {
		return cached
	}
	// Send only the cited evidence and proposed mechanism, fenced as repository data.
	const { filePath, symbolName, mechanism, findingType } = inspectionGuidanceInput
	const [{ template: promptTemplate }, performanceControlsBlock, fixGuidanceBlock, securityConductBlock] =
		await Promise.all([
			fetchPromptTemplate(GUIDANCE_PROMPT_NAMES[inspectionKind] ?? "prepare-inspection-guidance"),
			loadPerformanceControlsBlock(inspectionKind),
			loadPromptFragment("inspection-fix-guidance"),
			loadSecurityConductBlock(inspectionKind),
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
			[guidanceVariable(inspectionKind)]: JSON.stringify({
				...(inspectionKind === "security" ? { isExpectedBehaviorEligible: eligible } : {}),
				filePath,
				symbolName,
				mechanism,
				findingType,
				lines,
				dependencies,
				inspectionGuidanceEvidence,
			}),
		},
		{ performanceControlsBlock, fixGuidanceBlock, securityConductBlock },
	)
	const call = await withFindingDecision(inspectionKind, "guidance", () =>
		sendSchemaLockedInspectionCall({
			canSkipFailedInspectionRequest: true,
			pauseOnOutage: !!options.checkpointStore.flush,
			inspectionKind,
			litellmApiKey,
			role: "inspection",
			prompt,
			outputSchema: shouldAssessDispatch
				? dispatchSchema
				: inspectionKind === "security"
					? securityOutput
					: outputSchema,
			signal,
		}),
	)
	// keep the existing report if the judgment could not be paid or no allowed model could make it
	const unavailableJudgment = unavailableGuidance(call, inspectionGuidanceInput, skippedJudgment)
	if (unavailableJudgment) {
		return unavailableJudgment
	}
	// Guidance keeps no secret value of a file its evidence quotes
	const preparedGuidance = call.output?.guidance.trim() ?? ""
	const evidencePaths = [
		filePath,
		...quotedControlPaths,
		...dependencies.map(({ path: dependencyPath }) => dependencyPath),
	]
	const secretValues = toEvidenceSecretValues(snapshotFiles, evidencePaths, inspectionGuidanceInput)
	const { attempt, retained } = addition({
		call,
		eligible,
		isEnrichment,
		form,
		evidenceDigest,
		secretValues,
		preparedGuidance,
		reuse,
		evidence: [lines.text, ...excerpts.map(({ source }) => source)].join("\n"),
	})
	if (retained) {
		return retained
	}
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
		assessment: dispatchAssessment(shouldAssessDispatch, call.output),
		confirmed: call.output?.confirmed ?? null,
		...(eligible ? { securityProof: attempt } : {}),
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

// Deduct committed work before reserving the next batch.
export function remainingGuidanceDollars(checkpoint: InspectionCheckpoint): number {
	const available = checkpoint.architecture?.sharedLimitDollars ?? 0
	// Keep the original allowance across retries.
	return (
		available -
		(checkpoint.guidanceDollars ?? 0) -
		(checkpoint.architecture?.dollars ?? 0) -
		(checkpoint.rechecks?.spentDollars ?? 0)
	)
}

type GuidanceReuse = (securityProof?: SecurityProof | null) => Judgment
function priorJudgment(
	inspectionKind: InspectionKind,
	inspectionGuidanceInput: InspectionGuidanceInput,
	priorInspectionGuidanceInput: InspectionGuidanceInput | undefined,
	evidenceDigest: string,
	form: TestForm,
	checkpoint: InspectionCheckpoint,
): { eligible: boolean; isEnrichment: boolean; reuse: GuidanceReuse; skippedJudgment: Judgment; cached?: Judgment } {
	const saved = [inspectionGuidanceInput, priorInspectionGuidanceInput].find(
		(inspectionFinding) => inspectionFinding?.evidenceDigest === evidenceDigest && inspectionFinding.fixGuidance,
	)
	// Never let an enrichment attempt reverse an earlier decision.
	const prior = priorInspectionGuidanceInput ?? inspectionGuidanceInput
	const eligible = inspectionKind === "security" && supportsExpectedBehavior(inspectionGuidanceInput.findingType)
	const wasAttempted =
		prior.securityProof?.digest === evidenceDigest && prior.securityProof.promptVersion === SECURITY_GUIDANCE_VERSION
	// Judge changed evidence normally, including any contradiction.
	const isEnrichment =
		eligible &&
		prior.evidenceDigest === evidenceDigest &&
		!!prior.fixGuidance &&
		!prior.securityProof?.behavior &&
		"status" in prior &&
		(prior.status === "open" || prior.status === "reopened")
	// Preserve the pair even when the addition fails.
	const reuse = (securityProof = prior.securityProof): Judgment => ({
		confirmed: true,
		guidance: prior.fixGuidance ?? "",
		digest: prior.evidenceDigest ?? evidenceDigest,
		dollars: 0,
		securityProof: currentProof(securityProof, form),
	})

	// An unpaid judgment decides nothing, and an enrichment keeps the earlier one.
	const skippedJudgment = isEnrichment ? reuse() : { confirmed: null, guidance: "", digest: evidenceDigest, dollars: 0 }
	const state = { eligible, isEnrichment, reuse, skippedJudgment }
	if (isEnrichment && wasAttempted) {
		return { ...state, cached: reuse() }
	}
	if (saved?.fixGuidance && !isEnrichment) {
		return {
			...state,
			cached: {
				confirmed: true,
				guidance: saved.fixGuidance,
				digest: evidenceDigest,
				dollars: 0,
				securityProof: currentProof(saved.securityProof, form),
			},
		}
	}
	// Reuse decisions even after the allowance runs out.
	if (remainingGuidanceDollars(checkpoint) <= 0) {
		return { ...state, cached: skippedJudgment }
	}
	return state
}
function addition({
	call,
	eligible,
	isEnrichment,
	form,
	evidenceDigest,
	secretValues,
	preparedGuidance,
	reuse,
	evidence,
}: {
	call: {
		output?: { confirmed: boolean } | null
		providerFailed?: boolean
		dollars: number
	}
	eligible: boolean
	isEnrichment: boolean
	form: TestForm
	evidenceDigest: string
	secretValues: string[]
	preparedGuidance: string
	reuse: GuidanceReuse
	evidence: string
}): { attempt: SecurityProof; retained?: Judgment } {
	// Bind a completed attempt to this evidence even when the addition is unusable.
	const attempt: SecurityProof = { digest: evidenceDigest, promptVersion: SECURITY_GUIDANCE_VERSION }
	const proposed =
		call.output && "expectedBehavior" in call.output
			? expectedBehavior.safeParse(call.output.expectedBehavior).data
			: undefined
	// Require both the positive decision and usable prose.
	const safeBehavior =
		eligible && call.output?.confirmed ? validateExpectedBehavior(proposed, secretValues, evidence) : undefined
	if (safeBehavior && preparedGuidance) {
		attempt.behavior = { expectedBehavior: safeBehavior, testForm: form }
	}
	// Retry only a provider outage. A rejected addition preserves the entire prior decision.
	if (isEnrichment && !attempt.behavior) {
		return { attempt, retained: { ...reuse(call.providerFailed ? undefined : attempt), dollars: call.dollars } }
	}

	return { attempt }
}

function dispatchAssessment(dispatch: boolean, output: unknown): Judgment["assessment"] {
	return dispatch && output ? dispatchSchema.parse(output).assessment : undefined
}
// Leave an unpaid judgment to the next Inspection, and explain why a provider-bound one could not run.
function unavailableGuidance(
	call: { isAllowanceExhausted?: boolean; unavailableReason?: string; dollars: number },
	finding: InspectionGuidanceInput,
	skippedJudgment: Judgment,
): Judgment | undefined {
	const { isAllowanceExhausted, unavailableReason, dollars } = call
	if (isAllowanceExhausted) {
		return skippedJudgment
	}
	if (!unavailableReason) {
		return undefined
	}
	// Keep the earlier judgment of an enrichment, which decided this evidence before.
	if (skippedJudgment.confirmed) {
		return { ...skippedJudgment, dollars }
	}
	const decision = findingDecision(finding, "guidance", "unresolved", unavailableReason)
	return { ...skippedJudgment, decision, failure: unavailableReason, dollars }
}

// Make a registry template without the optional behavior schema fall back to the bundle.
function guidanceVariable(kind: InspectionKind): string {
	return kind === "security" ? "securityEvidence" : "evidence"
}
