// Request a model judgment for an earlier Inspection Finding at the pinned commit.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectionFindingSeverities } from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import type { ExpectedBehavior } from "@carlnotes/contracts/securityProof"
import { withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import {
	loadPerformanceControlsBlock,
	loadPromptFragment,
	loadSecurityConductBlock,
} from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { findingDecision, type InspectionDecision, judgeContradiction, rejectionEvidence } from "./inspectionDecisions"
import type { SymbolLines } from "./inspectionFindingFingerprint"
import type { SnapshotEvidence } from "./inspectionGuidanceEvidence"
import { toRecheckSymbolLines } from "./inspectionRecheckEvidence"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { findFileSecretValues, redactSecretValues } from "./secretValues"
import { assertionOutput, assessProof, type ProofCandidate, proofCandidates } from "./securityProofTests"
import { limitedSeverity } from "./verifyInspectionFinding"

const recheckOutput = z.strictObject({
	...rejectionEvidence,
	mechanismStatus: z.enum(["present", "absent", "uncertain"]),
	severity: z.enum(inspectionFindingSeverities),
	isOnHotPath: z.boolean(),
})

const securityOutput = recheckOutput.extend({ assertions: assertionOutput })
type SendModelRecheckOptions = Pick<
	RecheckInspectionFindingsOptions,
	"inspectionKind" | "litellmApiKey" | "fileChanges" | "signal" | "checkpointStore" | "repository"
> & {
	testProjects?: ReadonlySet<string>
	inspectionFinding: RecheckableInspectionFinding
	// whether the last Inspection left the finding unverified
	isUnverifiedFinding: boolean
	snapshotEvidence: SnapshotEvidence
}

/**
 * Requests a model judgment for a finding that local evidence could not resolve.
 */
export async function sendModelRecheck({
	testProjects,
	checkpointStore,
	inspectionKind,
	inspectionFinding,
	isUnverifiedFinding,
	snapshotEvidence,
	fileChanges,
	litellmApiKey,
	signal,
	repository,
}: SendModelRecheckOptions): Promise<{
	dollars: number
	result?: InspectionRecheckResult
	decision?: InspectionDecision
} | null> {
	// Fence the cited symbol and its dependencies.
	const { snapshotFiles } = snapshotEvidence
	const safeFiles = redactInspectionModelFiles({
		inspectionKind,
		selectionFiles: snapshotFiles,
		snapshotFiles,
		repository,
	})
	const excerpts: { path: string; source?: string; fromLine?: number }[] = []
	const symbolLines = toRecheckSymbolLines({
		excerpts,
		fileText: safeFiles.get(inspectionFinding.filePath) as string,
		finding: inspectionFinding,
		snapshotEvidence: { ...snapshotEvidence, snapshotFiles: safeFiles },
		inspectionKind,
		fileChanges,
		isUnverifiedFinding,
	})
	// Keep the candidate window independent of the production evidence.
	const behavior = inspectionKind === "security" ? inspectionFinding.securityProof?.behavior : undefined
	const candidates = behavior
		? proofCandidates(
				{ ...snapshotEvidence, snapshotFiles: safeFiles },
				inspectionFinding.filePath,
				behavior.expectedBehavior.sentence,
				testProjects,
			)
		: []
	const { prompt } = await buildInspectionFindingRecheckPrompt({
		proof: behavior ? { expectedBehavior: behavior.expectedBehavior, candidates } : undefined,
		inspectionKind,
		finding: inspectionFinding,
		symbolLines,
	})
	const {
		output: recheckOutputFields,
		dollars,
		stopReason,
		unavailableReason,
		isAllowanceExhausted,
	} = await withFindingDecision(inspectionKind, "recheck", () =>
		sendSchemaLockedInspectionCall({
			canSkipFailedInspectionRequest: true,
			pauseOnOutage: !!checkpointStore.flush,
			inspectionKind,
			litellmApiKey,
			prompt,
			outputSchema: behavior ? securityOutput : recheckOutput,
			signal,
		}),
	)

	// Leave the recheck to the next Inspection if its price no longer fits the allowance.
	if (isAllowanceExhausted) {
		return null
	}
	// Account for a paid call even if its judgment is unusable.
	if (!recheckOutputFields) {
		reportError(new Error(`a recheck returned no result: ${stopReason}`), "inspection")
		return {
			dollars,
			decision: findingDecision(
				inspectionFinding,
				"recheck",
				"unresolved",
				unavailableReason ?? "The model returned no usable recheck result.",
			),
		}
	}
	// Keep unsupported absence and uncertainty separate from verified removals.
	if (recheckOutputFields.mechanismStatus === "uncertain") {
		return {
			dollars,
			decision: findingDecision(
				inspectionFinding,
				"recheck",
				"unresolved",
				redactSecretValues(
					recheckOutputFields.reason?.trim() || "The recheck could not establish whether the mechanism remains.",
					findFileSecretValues(snapshotEvidence.snapshotFiles, [
						inspectionFinding.filePath,
						...excerpts.map((row) => row.path),
					]),
				),
			),
		}
	}
	const decision =
		recheckOutputFields.mechanismStatus === "absent"
			? judgeContradiction({
					finding: inspectionFinding,
					stage: "recheck",
					output: recheckOutputFields,
					snapshotFiles: safeFiles,
					lines: symbolLines,
					excerpts,
				})
			: undefined
	if (decision && !decision.contradiction) {
		return { dollars, decision }
	}
	return {
		dollars,
		decision,
		result: toModelRecheckResult({
			securityProof:
				behavior && inspectionFinding.securityProof && recheckOutputFields.mechanismStatus === "absent"
					? {
							...inspectionFinding.securityProof,
							behavior: assessProof(
								behavior,
								candidates,
								assertionOutput.parse("assertions" in recheckOutputFields ? recheckOutputFields.assertions : null),
							),
						}
					: undefined,
			inspectionKind,
			finding: inspectionFinding,
			output: recheckOutputFields,
			symbolLines,
		}),
	}
}

function toModelRecheckResult({
	securityProof,
	inspectionKind,
	finding: inspectionFinding,
	output: modelRecheckOutput,
	symbolLines,
}: {
	inspectionKind: InspectionKind
	finding: RecheckableInspectionFinding
	securityProof?: RecheckableInspectionFinding["securityProof"]
	output: z.infer<typeof recheckOutput>
	symbolLines: SymbolLines
}): InspectionRecheckResult | undefined {
	// Leave uncertain findings open.
	if (modelRecheckOutput.mechanismStatus === "uncertain") {
		return undefined
	}
	const findingLines = { filePath: inspectionFinding.filePath, linesText: symbolLines.text }
	return {
		mechanismStatus: modelRecheckOutput.mechanismStatus,
		...(securityProof ? { securityProof } : {}),
		severity: limitedSeverity(inspectionKind, inspectionFinding.findingType, modelRecheckOutput.severity, findingLines),
		isOnHotPath: modelRecheckOutput.isOnHotPath && (inspectionKind !== "security" || inspectionFinding.isOnHotPath),
		isCut: symbolLines.isCut,
	}
}

/**
 * Builds a recheck's prompt, with the stored finding and the symbol's current lines fenced.
 */
export async function buildInspectionFindingRecheckPrompt({
	proof,
	inspectionKind,
	finding: inspectionFinding,
	symbolLines,
}: {
	inspectionKind: InspectionKind
	proof?: { expectedBehavior: ExpectedBehavior; candidates: ProofCandidate[]; proofOnly?: boolean }
	finding: Pick<
		RecheckableInspectionFinding,
		"filePath" | "symbolName" | "findingType" | "mechanism" | "severity" | "isOnHotPath"
	>
	symbolLines: SymbolLines
}): Promise<BuiltPrompt> {
	const { filePath, symbolName, findingType, mechanism, severity, isOnHotPath } = inspectionFinding
	const findingText = [
		`file: ${filePath}`,
		`symbol: ${symbolName}`,
		`type: ${findingType}`,
		`mechanism: ${mechanism}`,
		`severity: ${severity}`,
		`isOnHotPath: ${isOnHotPath}`,
	]
	// the kind's recheck prompt and the fragments it splices, with the severity rule for every kind but Security
	const [
		{ template, name, registryPrompt },
		inspectionHotPathBlock,
		performanceControlsBlock,
		performanceSeverityBlock,
		recheckEvidenceBlock,
		securityConductBlock,
	] = await Promise.all([
		fetchPromptTemplate(inspectionKind === "security" ? "inspection-security-recheck" : "inspection-finding-recheck"),
		loadPromptFragment("inspection-hot-path"),
		loadPerformanceControlsBlock(inspectionKind),
		inspectionKind === "security" ? "" : loadPromptFragment("inspection-performance-severity"),
		loadPromptFragment("inspection-recheck-evidence"),
		loadSecurityConductBlock(inspectionKind),
	])
	const untrustedValues = {
		proofEvidence: JSON.stringify(
			proof
				? {
						...proof,
						candidates: proof.candidates.map(({ path, startLine, lines }, candidateIndex) => ({
							candidateIndex,
							path,
							startLine,
							lines: lines.map((text, index) => [startLine + index, text]),
						})),
					}
				: null,
		),
		finding: findingText.join("\n"),
		symbolLines: symbolLines.text || "none",
	}
	const prompt = writePrompt(template, untrustedValues, {
		securityConductBlock,
		inspectionHotPathBlock,
		performanceControlsBlock,
		performanceSeverityBlock,
		recheckEvidenceBlock,
		inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
	})
	return { prompt, name, registryPrompt }
}
