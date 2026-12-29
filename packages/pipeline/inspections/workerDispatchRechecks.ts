// Revisit structured worker dispatches that a previous read left without a finding.
import {
	inspectionFindingImpacts,
	inspectionFindingSeverities,
	inspectionFixEfforts,
	MAX_FINDING_FIX_CHARS,
} from "@carlnotes/contracts/inspectionFindings"
import { z } from "zod"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { type InspectionDecision, verificationRejection } from "./inspectionDecisions"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import type { InspectionGuidanceInput, SnapshotEvidence } from "./inspectionGuidanceEvidence"
import { MAX_PROMPT_CANDIDATES } from "./inspectionStaticChecks"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

// Ask for the fields a finder would otherwise supply. A static signal has no severity or hot-path authority.
export const workerAssessment = z.object({
	severity: z.enum(inspectionFindingSeverities),
	impact: z.enum(inspectionFindingImpacts),
	isOnHotPath: z.boolean(),
	fixEffort: z.enum(inspectionFixEfforts),
})
type WorkerDispatch = InspectionGuidanceInput & { fingerprint: string; focusLine: number; observation: string }

// Reuse the subject's frozen paths, including selected neighbors whose module changed around them.
export function unreportedWorkerDispatches(
	checkpoint: InspectionCheckpoint,
	snapshot: SnapshotEvidence,
	storedFindings: RecheckableInspectionFinding[],
	allLeads = false,
): WorkerDispatch[] {
	const candidates: WorkerDispatch[] = []
	const knownFingerprints = new Set([
		...(checkpoint.excludedFindingFingerprints ?? []),
		...(checkpoint.unverifiedFingerprints ?? []),
	])
	// Preserve earlier decisions, including fixes awaiting confirmation.
	for (const finding of [...storedFindings, ...checkpoint.pass.findings]) {
		knownFingerprints.add(finding.fingerprint)
	}
	const eligiblePaths = checkpoint.pass.scopePathsBySubject?.capacityAndDeploys ?? []
	// Avoid another call for an accepted report or an earlier finding under a qualified name.
	const priorPoolFindings = [...storedFindings, ...checkpoint.pass.findings].filter(
		(row) => row.findingType === "sharedWorkerPool",
	)
	for (const filePath of eligiblePaths) {
		for (const candidate of dispatchesInFile(snapshot, filePath)) {
			// Match the location when the original analyst qualified the symbol differently.
			if (
				knownFingerprints.has(candidate.fingerprint) ||
				priorPoolFindings.some(
					(finding) =>
						finding.filePath === filePath &&
						finding.startLine <= candidate.focusLine &&
						finding.endLine >= candidate.focusLine,
				)
			) {
				continue
			}
			// Count each new identity once across overlapping scope paths.
			knownFingerprints.add(candidate.fingerprint)
			candidates.push(candidate)
			// Keep the ordinary prompt limit. The file analyzer judges every dispatch in its own file.
			if (!allLeads && candidates.length === MAX_PROMPT_CANDIDATES) {
				return candidates
			}
		}
	}
	return candidates
}

// Require an enclosing symbol from the pinned map and the exact dispatch from the syntax rule.
function* dispatchesInFile(snapshot: SnapshotEvidence, filePath: string): Generator<WorkerDispatch> {
	const file = snapshot.mapFilesByPath.get(filePath)
	const dispatches = snapshot.workerDispatches?.get(filePath)
	if (!file || !dispatches) {
		return
	}
	// Keep the handler and registration in the same symbol.
	for (const [focusLine, observation] of dispatches) {
		const symbol = file.symbols.find((entry) => entry.line <= focusLine && entry.endLine >= focusLine)
		if (!symbol) {
			continue
		}
		// Propose only the contention implied by these two branches. The model checks actual isolation.
		const identity = { filePath, symbolName: symbol.name, findingType: "sharedWorkerPool" as const }
		const fingerprint = toInspectionFindingFingerprint({ inspectionKind: "performance", ...identity })
		yield {
			...identity,
			fingerprint,
			focusLine,
			observation,
			startLine: focusLine,
			endLine: focusLine,
			mechanism: `${observation} Long jobs can occupy the shared slots and delay the other handler.`,
			qualityEvidence: { sites: [{ path: filePath, line: focusLine }] },
		}
	}
}

// Require both independent confirmation and the normal local verifier before inserting an issue.
export function verifyWorkerDispatch(
	snapshot: SnapshotEvidence,
	candidate: WorkerDispatch,
	assessment: z.infer<typeof workerAssessment>,
	guidance: string,
	onRejection: (decision: InspectionDecision) => void,
): VerifiedInspectionFinding | undefined {
	const verification = verifyInspectionFinding({
		inspectionKind: "performance",
		snapshotFiles: snapshot.snapshotFiles,
		mapFilesByPath: snapshot.mapFilesByPath,
		report: {
			...candidate,
			...assessment,
			subject: "capacityAndDeploys",
			controlCheckExplanation: candidate.observation,
			fix: guidance.slice(0, MAX_FINDING_FIX_CHARS),
		},
	})
	if (verification.status === "refused") {
		onRejection(verificationRejection(candidate, verification.reason))
		return
	}
	return verification.inspectionFinding
}
