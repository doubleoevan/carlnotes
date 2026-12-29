// Retain private decision evidence with the encrypted read. Never copy a source quote into a receipt.
import { z } from "zod"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { SymbolLines } from "./inspectionFindingFingerprint"
import { findFileSecretValues, redactSecretValues } from "./secretValues"

type Location = { filePath: string; line: number }
type FindingSite = {
	filePath: string
	findingType: string
	startLine: number
	focusLine?: number
	fingerprint?: string
}

export type InspectionDecision = Location & {
	stage: "verification" | "guidance" | "recheck" | "comparison"
	outcome: "rejected" | "removed" | "retained" | "unresolved" | "clamped" | "normalized" | "separate" | "merged"
	findingType: string
	fingerprint?: string
	reason: string
	other?: Location & { fingerprint: string; findingType: string }
	contradiction?: Location
	citedSites?: Location[]
}

// Require named evidence on negative judgments. Older replies without these fields cannot remove a finding.
export const rejectionEvidence = {
	reason: z.string().nullable().default(null),
	contradiction: z
		.object({
			filePath: z.string(),
			line: z.number().int(),
			exactSourceLine: z.string(),
		})
		.nullable()
		.default(null),
}
type JudgmentEvidence = { reason?: string | null; contradiction?: z.infer<typeof rejectionEvidence.contradiction> }

// keep each decision even when the model corrects a proposal later in the turn
export function recordDecision(pass: InspectionFindingPassCheckpoint, decision: InspectionDecision): void {
	pass.decisions ??= []
	pass.decisions.push(decision)
}

function shortenDecisionText(text: string): string {
	return text.replace(/\s+/g, " ").trim().slice(0, 320)
}

/** Records a rejection at the proposed location, even when the file is missing. */
export function verificationRejection(input: unknown, reason: string): InspectionDecision {
	const fields = (input && typeof input === "object" ? input : {}) as Partial<FindingSite>
	const line = fields.focusLine ?? fields.startLine
	// Never invent a citation for a missing location or persist arbitrary tool values.
	return {
		stage: "verification",
		outcome: "rejected",
		filePath:
			typeof fields.filePath === "string" ? shortenDecisionText(redactSecretValues(fields.filePath)) : "<missing>",
		line: typeof line === "number" && Number.isSafeInteger(line) ? line : 0,
		findingType:
			typeof fields.findingType === "string" ? shortenDecisionText(redactSecretValues(fields.findingType)) : "unknown",
		reason: shortenDecisionText(redactSecretValues(reason)),
	}
}

/** Locate a decision at the original issue. A validated contradiction can cite a different location. */
export function findingDecision(
	finding: FindingSite,
	stage: InspectionDecision["stage"],
	outcome: InspectionDecision["outcome"],
	reason: string,
): InspectionDecision {
	const { filePath, findingType, focusLine, startLine, fingerprint } = finding
	return {
		stage,
		outcome,
		filePath,
		line: focusLine ?? startLine,
		findingType,
		fingerprint,
		reason: shortenDecisionText(reason),
	}
}

type EvidenceExcerpt = { path: string; source?: string; fromLine?: number }
type JudgmentContext = {
	finding: FindingSite
	stage: "guidance" | "recheck"
	output: JudgmentEvidence
	snapshotFiles: Map<string, string>
	lines: SymbolLines
	excerpts?: EvidenceExcerpt[]
	secretValues?: string[]
}

// Match the entire redacted source line, at its real coordinate, inside the evidence this judgment saw.
function citedContradiction(context: JudgmentContext): Location | undefined {
	const { output, lines, finding, snapshotFiles, excerpts } = context
	if (!output.contradiction || !output.reason?.trim()) {
		return
	}
	// Reject blank or multiline quotes before inspecting the file.
	const { filePath, line, exactSourceLine } = output.contradiction
	const source = exactSourceLine.trim()
	if (line < 1 || /^(?:\/\/|\/\*|#|<!--)/.test(source) || !/[\p{L}\p{N}]/u.test(source) || /[\r\n]/.test(source)) {
		return
	}
	// Reject guesses, claims of missing evidence and invented or stale coordinates.
	const pinned = snapshotFiles.get(filePath)?.split("\n")[line - 1]?.trim()
	if (
		pinned !== source ||
		output.reason.trim().length < 12 ||
		/\b(?:uncertain|unsupported|(?:insufficient|missing|no|not enough) evidence|cannot (?:confirm|verify|determine)|lack of proof|not (?:demonstrated|established|shown))\b/i.test(
			output.reason.trim(),
		)
	) {
		return
	}
	const isInPrimaryRange =
		filePath === finding.filePath && lines.ranges.some((range) => line >= range.startLine && line <= range.endLine)
	// Keep other files outside the decision unless their supplied excerpt actually contains this line.
	const isInSuppliedExcerpt = excerpts?.some((excerpt) => {
		if (excerpt.path !== filePath || !excerpt.source) {
			return false
		}
		// Use original coordinates whenever the excerpt is contiguous.
		const supplied = excerpt.source.split("\n")
		return excerpt.fromLine !== undefined
			? supplied[line - excerpt.fromLine]?.trim() === source
			: supplied.some((text) => text.trim() === source)
	})
	return isInPrimaryRange || isInSuppliedExcerpt ? { filePath, line } : undefined
}

/** Separate a supported contradiction from a doubt about a locally verified report. */
export function judgeContradiction(context: JudgmentContext): InspectionDecision {
	const { finding, stage, output, snapshotFiles, secretValues } = context
	const contradiction = citedContradiction(context)
	const secrets =
		secretValues ??
		findFileSecretValues(snapshotFiles, [finding.filePath, ...(context.excerpts ?? []).map((row) => row.path)])
	// Save the explanation without private values or an untrusted source quote.
	const reason = redactSecretValues(output.reason?.trim() || "No rejection reason was supplied.", secrets)
	if (!contradiction) {
		return findingDecision(finding, stage, "retained", `No verified contradiction in the pinned evidence. ${reason}`)
	}
	return { ...findingDecision(finding, stage, "removed", reason), contradiction }
}
