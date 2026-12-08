// code's verification of a reported Inspection Finding against the snapshot, with no model: its fields and their
// limits, its finding type, its subject, its file, its line range, its focus line, and its symbol. a refusal returns a
// reason the model can correct, and a repeat report of a fingerprint replaces the first report's fields
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_KINDS,
	type InspectionFindingType,
	type InspectionSubject,
	inspectionFindingImpacts,
	inspectionFindingSeverities,
	inspectionFixEfforts,
	MAX_FINDING_FIX_CHARS,
	MAX_FINDING_MECHANISM_CHARS,
	MAX_FIX_SKETCH_LINES,
	MODULE_SYMBOL_NAME,
} from "@carlnotes/contracts/inspections"
import { z } from "zod"
import { holdsSymbolName, toFileLines, toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"

// the most lines a finding's line range may hold
const MAX_FINDING_RANGE_LINES = 200

// a report as the model sends it, with each field's limit
export const inspectionFindingReport = z.object({
	filePath: z.string().min(1),
	symbolName: z.string().min(1),
	findingType: z.string().min(1),
	startLine: z.number().int().positive(),
	endLine: z.number().int().positive(),
	focusLine: z.number().int().positive(),
	mechanism: z.string().trim().min(1).max(MAX_FINDING_MECHANISM_CHARS),
	fix: z.string().trim().min(1).max(MAX_FINDING_FIX_CHARS),
	impact: z.enum(inspectionFindingImpacts),
	severity: z.enum(inspectionFindingSeverities),
	isOnHotPath: z.boolean(),
	subject: z.string().min(1),
	fixEffort: z.enum(inspectionFixEfforts),
	fixSketch: z
		.string()
		.refine((fixSketch) => toFileLines(fixSketch).length <= MAX_FIX_SKETCH_LINES, {
			error: `Too big: expected at most ${MAX_FIX_SKETCH_LINES} lines`,
		})
		.optional(),
})

// a parsed report
type InspectionFindingReport = z.infer<typeof inspectionFindingReport>

// a verified finding: the report's fields with one of its kind's finding types and subjects, a missing sketch as null,
// and its fingerprint
export type VerifiedInspectionFinding = Omit<InspectionFindingReport, "findingType" | "subject" | "fixSketch"> & {
	findingType: InspectionFindingType
	subject: InspectionSubject
	fixSketch: string | null
	fixGuidance?: string | null
	evidenceDigest?: string | null
	fingerprint: string
}

// what verification returns: the verified finding, or the reason the report is refused
export type InspectionFindingVerification =
	| { status: "verified"; finding: VerifiedInspectionFinding }
	| { status: "refused"; reason: string }

// the inspection kind, the report as the model sent it, and the snapshot's files as text by path
export type VerifyInspectionFindingOptions = {
	inspectionKind: InspectionKind
	report: unknown
	snapshotFiles: Map<string, string>
}

/**
 * Verifies a reported finding against the snapshot with no model, and returns the finding or a reason to correct it.
 */
export function verifyInspectionFinding({
	inspectionKind,
	report,
	snapshotFiles,
}: VerifyInspectionFindingOptions): InspectionFindingVerification {
	// refuse a missing field or a field past its limit
	const parsedReport = inspectionFindingReport.safeParse(report)
	if (!parsedReport.success) {
		const issueReasons = parsedReport.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
		return { status: "refused", reason: issueReasons.join("\n") }
	}

	// refuse a finding type outside the kind's
	const { findingType, subject, filePath } = parsedReport.data
	const kindFindingTypes: readonly string[] = INSPECTION_KINDS[inspectionKind].findingTypes
	if (!isInspectionFindingType(findingType, kindFindingTypes)) {
		return { status: "refused", reason: `findingType must be one of: ${kindFindingTypes.join(", ")}` }
	}

	// refuse a subject outside the kind's
	const kindSubjects: readonly string[] = INSPECTION_KINDS[inspectionKind].subjects
	if (!isInspectionSubject(subject, kindSubjects)) {
		return { status: "refused", reason: `subject must be one of: ${kindSubjects.join(", ")}` }
	}

	// refuse a file the snapshot does not hold
	const fileText = snapshotFiles.get(filePath)
	if (fileText === undefined) {
		return { status: "refused", reason: `the snapshot holds no file at ${filePath}` }
	}

	// refuse a range, a focus line, or a symbol that the file does not bear out
	const locationRefusal = toLocationRefusal({ fileText, report: parsedReport.data })
	if (locationRefusal !== null) {
		return { status: "refused", reason: locationRefusal }
	}

	// the verified finding, with its fingerprint
	const { symbolName, fixSketch } = parsedReport.data
	const fingerprint = toInspectionFindingFingerprint({ inspectionKind, filePath, symbolName, findingType })
	const finding = { ...parsedReport.data, findingType, subject, fixSketch: fixSketch ?? null, fingerprint }
	return { status: "verified", finding }
}

/**
 * Returns a pass's findings, one for each fingerprint, where a later report replaces the earlier one's fields.
 */
export function toPassFindings(verifiedFindings: VerifiedInspectionFinding[]): VerifiedInspectionFinding[] {
	// a map keeps each fingerprint at its first report's place and takes the last report's fields
	const findingsByFingerprint = new Map<string, VerifiedInspectionFinding>()
	for (const finding of verifiedFindings) {
		findingsByFingerprint.set(finding.fingerprint, finding)
	}
	return [...findingsByFingerprint.values()]
}

// check that a finding type is one of the kind's
function isInspectionFindingType(
	findingType: string,
	kindFindingTypes: readonly string[],
): findingType is InspectionFindingType {
	return kindFindingTypes.includes(findingType)
}

// check whether a reported subject is one of the inspection kind's
function isInspectionSubject(subject: string, kindSubjects: readonly string[]): subject is InspectionSubject {
	return kindSubjects.includes(subject)
}

// the reason a report's range, focus line, or symbol fails its file, or null if they pass
function toLocationRefusal({ fileText, report }: { fileText: string; report: InspectionFindingReport }): string | null {
	// the report's place, and the file's lines
	const { filePath, symbolName, startLine, endLine, focusLine } = report
	const lines = `lines ${startLine} to ${endLine}`
	const fileLines = toFileLines(fileText)

	// the range runs forward and ends inside the file
	if (endLine < startLine) {
		return `endLine ${endLine} is before startLine ${startLine}`
	}
	if (endLine > fileLines.length) {
		return `${lines} end past the end of ${filePath}, which has ${fileLines.length} lines`
	}

	// the range is within the limit, and the focus line is in it
	if (endLine - startLine + 1 > MAX_FINDING_RANGE_LINES) {
		return `${lines} are over the limit of ${MAX_FINDING_RANGE_LINES} lines`
	}
	if (focusLine < startLine || focusLine > endLine) {
		return `focusLine ${focusLine} is outside ${lines}`
	}

	// a named symbol's last segment is in the range as a whole word, and top-level code names none
	const rangeText = fileLines.slice(startLine - 1, endLine).join("\n")
	if (symbolName !== MODULE_SYMBOL_NAME && !holdsSymbolName({ text: rangeText, symbolName })) {
		return `the last segment of ${symbolName} appears nowhere in ${lines} of ${filePath}`
	}
	return null
}
