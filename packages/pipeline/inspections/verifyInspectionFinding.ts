// code's verification of a reported Inspection Finding against the snapshot, with no model: its fields and their
// limits, its finding type, its subject, its file, its line range, its focus line, and its symbol. a refusal returns a
// reason the model can correct, and a repeat report of a fingerprint replaces the first report's fields
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity } from "@carlnotes/contracts/inspectionFindings"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KINDS,
	type InspectionFindingType,
	type InspectionSubject,
	isPerformanceControlSubject,
} from "@carlnotes/contracts/inspections"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import type { InspectionDecision } from "./inspectionDecisions"
import { toFileLines, toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { verifyFindingLocations } from "./inspectionFindingLocations"
import {
	type CitedSite,
	type InspectionFindingReport,
	type PerformanceFindingReport,
	toCitedSites,
	toFindingReportSchema,
} from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { isRolloutInstruction } from "./inspectionRollout"
import { isWorkerQueueLine } from "./inspectionStaticChecks"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { findFileSecretValues, redactInspectionSecretValues } from "./secretValues"
import { toLimitedQualitySeverity, verifyQualityInspectionFinding } from "./verifyQualityInspectionFinding"
import { toLimitedSecuritySeverity, verifySecurityInspectionFinding } from "./verifySecurityInspectionFinding"

// The model supplies additional sites. Stored evidence includes the primary citation once and all distinct additional sites.
type InspectionFindingEvidence = {
	sites: CitedSite[]
	relatedSubjects?: InspectionSubject[]
	// Limit repeat matching to the primary report's original sites.
	primarySiteCount?: number
	responsibilities?: string[]
	namingEvidence?: string
}

/**
 * Returns a severity within its kind's limit, the same at admission and at recheck. A Security credential's lines say
 * whether it is a test credential, which is low at most.
 */
export function limitedSeverity(
	inspectionKind: InspectionKind,
	findingType: InspectionFindingType,
	severity: InspectionFindingSeverity,
	findingLines?: { filePath: string; linesText: string },
): InspectionFindingSeverity {
	// Security keeps the less severe of the report's severity and its finding type's limit
	if (inspectionKind === "security") {
		return toLimitedSecuritySeverity(findingType, severity, findingLines)
	}
	return inspectionKind === "quality" ? toLimitedQualitySeverity(findingType, severity) : severity
}

// a verified finding: the report's fields with one of its kind's finding types and subjects, a missing sketch as null,
// and its fingerprint
export type VerifiedInspectionFinding = Omit<InspectionFindingReport, "findingType" | "subject" | "fixSketch"> & {
	findingType: InspectionFindingType
	subject: InspectionSubject
	fixSketch: string | null
	fixGuidance?: string | null
	evidenceDigest?: string | null
	fingerprint: string
	// Match a merged report to an earlier interim without publishing these identities.
	mergedFingerprints?: string[]
	// the cited sites, which Security stores here too, and the breadth that ranking reads
	qualityEvidence?: InspectionFindingEvidence | null
	rolloutWorkerSites?: (CitedSite & { symbolName?: string })[]
	affectedModules?: number
	affectedSites?: number
}

// what verification returns: the verified finding, or the reason the report is refused
export type InspectionFindingVerification =
	| { status: "verified"; inspectionFinding: VerifiedInspectionFinding; corrections?: InspectionDecision[] }
	| { status: "refused"; reason: string }

// the inspection kind, the report as the model sent it, the snapshot's files as text by path and their map entries.
// verify package declarations and calls against snapshot text when no symbol map is supplied
export type VerifyInspectionFindingOptions = {
	inspectionKind: InspectionKind
	report: unknown
	snapshotFiles: Map<string, string>
	mapFilesByPath?: ReadonlyMap<string, InspectionRepositoryMapFile>
	sourceCandidates?: readonly SourceReaderCandidate[]
}

// a parsed Performance or Tech Stack report with its checked finding type and subject
type VerifyPerformanceOptions = Omit<VerifyInspectionFindingOptions, "report"> & {
	report: PerformanceFindingReport
	findingType: InspectionFindingType
	subject: InspectionSubject
}

/**
 * Verifies a reported finding against the snapshot with no model, and returns the finding or a reason to correct it.
 */
export function verifyInspectionFinding({
	inspectionKind,
	report,
	snapshotFiles,
	mapFilesByPath,
	sourceCandidates,
}: VerifyInspectionFindingOptions): InspectionFindingVerification {
	// refuse a missing field or a field past its limit
	const parsedReport = toFindingReportSchema(inspectionKind).safeParse(report)
	if (!parsedReport.success) {
		const issueReasons = parsedReport.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
		return { status: "refused", reason: issueReasons.join("\n") }
	}

	// refuse a finding type outside the kind's
	const { findingType, subject } = parsedReport.data
	const kindFindingTypes: readonly string[] = INSPECTION_KINDS[inspectionKind].findingTypes
	if (!isInspectionFindingType(findingType, kindFindingTypes)) {
		return { status: "refused", reason: `findingType must be one of: ${kindFindingTypes.join(", ")}` }
	}

	// refuse a subject outside the kind's
	const kindSubjects: readonly string[] = INSPECTION_KINDS[inspectionKind].subjects
	if (!isInspectionSubject(subject, kindSubjects)) {
		return { status: "refused", reason: `subject must be one of: ${kindSubjects.join(", ")}` }
	}

	// check the parsed copy before deriving fingerprints or promoting a rollout
	const options = {
		inspectionKind,
		report: parsedReport.data,
		findingType,
		subject,
		snapshotFiles,
		mapFilesByPath,
		sourceCandidates,
	}
	const locations = verifyFindingLocations(options)
	if ("reason" in locations) {
		return { status: "refused", reason: locations.reason }
	}
	// attach corrections only to accepted proposals
	const verified = verifyFindingEvidence(options)
	if (verified.status === "verified" && locations.corrections.length) {
		verified.corrections = locations.corrections
	}
	return verified
}

function verifyFindingEvidence(options: VerifyPerformanceOptions): InspectionFindingVerification {
	const { inspectionKind, report, findingType, subject, snapshotFiles, mapFilesByPath } = options
	// Quality and Security check their own evidence
	if (inspectionKind === "quality") {
		return verifyQualityInspectionFinding(report, findingType, subject, snapshotFiles, mapFilesByPath)
	}
	if (inspectionKind === "security") {
		return verifySecurityInspectionFinding(report, findingType, subject, snapshotFiles)
	}

	// Performance and Tech Stack check their supporting sites. a release finding also checks its rollout
	return findingType === "deployInterruptsLongWork" ? verifyReleaseLocation(options) : verifyPerformance(options)
}

// Only promote an explicit rollout in the submitted evidence. A deployment definition alone need not replace a worker.
function verifyReleaseLocation(performanceOptions: VerifyPerformanceOptions): InspectionFindingVerification {
	const { report, snapshotFiles, sourceCandidates = [] } = performanceOptions
	const { supportingSites = [], filePath, symbolName, startLine, endLine, focusLine } = report
	// use only lines explicitly submitted as evidence.
	const primary = { filePath, symbolName, startLine, endLine, focusLine }
	const line = (site: typeof primary): string =>
		(toFileLines(snapshotFiles.get(site.filePath) ?? "")[site.focusLine - 1] ?? "").trim()

	// Prefer an explicitly cited replacement over a registration, duration, or grace period.
	const isRollout = (site: typeof primary): boolean => isRolloutInstruction(line(site))
	const matches = supportingSites.filter(isRollout)
	const target = isRollout(primary) ? primary : matches.length === 1 ? matches[0] : undefined
	// reject an ambiguous rollout instead of guessing a file.
	if (
		!target &&
		(/\b(?:new\s+(?:\w+\.)?Worker|Worker\.(?:run|create)|terminationGracePeriodSeconds|kubectl|helm|docker(?:-compose)?|flyctl)\b/.test(
			line(primary),
		) ||
			matches.length > 1)
	) {
		return {
			status: "refused",
			reason:
				"Cite the release instruction that replaces the busy worker as the primary site. Cite the worker and its shutdown settings as supporting sites.",
		}
	}

	// Change the full location before deriving the fingerprint and evidence digest.
	const site = target ?? primary
	const located =
		site === primary
			? report
			: { ...report, ...site, supportingSites: [primary, ...supportingSites.filter((other) => other !== site)] }
	const performanceVerification = verifyPerformance({ ...performanceOptions, report: located })
	// Take a worker from its line or from the source reader, which knows the worker libraries of a parsed language.
	const registersWorker = (citedSite: typeof primary): boolean =>
		isWorkerQueueLine(line(citedSite)) ||
		sourceCandidates.some(
			(candidate) =>
				candidate.checkName === "workerQueue" &&
				candidate.path === citedSite.filePath &&
				candidate.line === citedSite.focusLine,
		)
	// Transfer history only from supporting lines that actually register a worker.
	if (target && performanceVerification.status === "verified") {
		performanceVerification.inspectionFinding.rolloutWorkerSites = (located.supportingSites ?? [])
			.filter((support) => registersWorker(support) && !isRollout(support))
			.map((support) => ({ path: support.filePath, line: support.focusLine, symbolName: support.symbolName }))
	}
	return performanceVerification
}

function isActionableLine(focusLineText: string): boolean {
	const functionDeclarationPattern =
		/^(?:(?:export|default|async|public|private|static)\s+)*(?:function|def|func|fn)\s+\w+\s*\([^)]*\)\s*(?:[:{;]|$)\s*$/
	// match a Rust declaration with its visibility, generics and return type, up to the start of its body. a name follows
	// `fn`, so a JavaScript variable of that name is no declaration
	const rustDeclarationPattern =
		/^(?:(?:pub(?:\([^)]*\))?|const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*fn\s+(?:r#)?\w+\s*[<(][^{}]*(?:\{\s*)?$/
	// match a Kotlin declaration with its modifiers, receiver and return type, up to the start of its body. a line with an
	// equals sign can hold the body itself
	const kotlinDeclarationPattern = /^(?:[a-z]+\s+)*fun\s[^(){}=]+\([^{}=]*(?:\{\s*)?$/
	if (kotlinDeclarationPattern.test(focusLineText)) {
		return false
	}
	// Reject bare declarations, empty delimiters and comments.
	return (
		Boolean(focusLineText) &&
		!functionDeclarationPattern.test(focusLineText) &&
		!rustDeclarationPattern.test(focusLineText) &&
		!/^[{}()[\],;]+$/.test(focusLineText) &&
		!/^\s*(?:\/\/|#|\/\*|\*|(?:export\s+)?(?:const|let|class|function|import)\s+\w+\s*(?:[;{]|$))/.test(focusLineText)
	)
}

// Anchor a control on the single model call the reader located in the verified span.
// Leave wrappers, clipped excerpts and ambiguous dispatches at the reviewer's cited line.
function performanceFocusLine(
	report: PerformanceFindingReport,
	candidates: readonly SourceReaderCandidate[] | undefined,
	mapFile: InspectionRepositoryMapFile | undefined,
	lines: string[],
): number {
	if (report.subject !== "aiCalls" || !candidates) {
		return report.focusLine
	}
	// Require the named symbol to enclose the submitted range.
	const { filePath, symbolName, startLine, endLine } = report
	const declarations = readSymbolRanges({ mapFile, symbolName })
	if (!declarations.some((range) => range.startLine <= startLine && range.endLine >= endLine)) {
		return report.focusLine
	}
	// Consider only visible dispatches inside this finding, even on a partial read.
	const calls = new Set<number>()
	for (const { path, checkName, line } of candidates) {
		if (path !== filePath || checkName !== "modelCall") {
			continue
		}
		// Exclude candidates hidden by the selection.
		if (line >= startLine && line <= endLine && isActionableLine(lines[line - 1]?.trim() ?? "")) {
			calls.add(line)
		}
	}
	const [dispatch] = calls
	return calls.size === 1 && dispatch !== undefined ? dispatch : report.focusLine
}

// Preserve additional verified citations even when a legacy Performance type needs no control explanation.
function performanceEvidence(
	sites: CitedSite[] | null,
	requiresControls: boolean,
	supportingCount: number,
): { qualityEvidence?: InspectionFindingEvidence } {
	return sites && (requiresControls || supportingCount > 0) ? { qualityEvidence: { sites } } : {}
}

// Reuse the primary verifier for every cited location. The model traces controls, not the static patterns.
function verifyPerformance({
	report,
	findingType,
	subject,
	snapshotFiles,
	mapFilesByPath,
	sourceCandidates,
	inspectionKind,
}: VerifyPerformanceOptions): InspectionFindingVerification {
	const { filePath, symbolName, fixSketch } = report
	// A new subject and its types must match in both directions. Legacy types keep their original flexibility.
	const expectedSubject = FINDING_TYPE_SUBJECTS[findingType]
	const requiresPerformanceControlEvidence = isPerformanceControlSubject(expectedSubject)
	if ((requiresPerformanceControlEvidence || isPerformanceControlSubject(subject)) && expectedSubject !== subject) {
		return { status: "refused", reason: "Wrong Performance subject for type" }
	}

	// require an explanation of the controls before checking their sites
	const { supportingSites = [], controlCheckExplanation, ...fields } = report
	if (requiresPerformanceControlEvidence && !controlCheckExplanation) {
		return { status: "refused", reason: "Explain the applicable controls checked and why they fail on this path" }
	}

	// Keep the loop, timeout or save site as supporting evidence for the actual dispatch.
	const fileLines = toFileLines(snapshotFiles.get(filePath) ?? "")
	fields.focusLine = performanceFocusLine(report, sourceCandidates, mapFilesByPath?.get(filePath), fileLines)
	// Merge repeated sites and retain the original control when the call is on a different line.
	const sites = toCitedSites(
		[fields, report, ...supportingSites].map((site) => ({
			path: site.filePath,
			line: site.focusLine,
		})),
		snapshotFiles,
	)
	// inspect the cited source line
	const focusLineText = (fileLines[report.focusLine - 1] ?? "").trim()
	// require an actionable performance location
	if (requiresPerformanceControlEvidence && (!sites || !isActionableLine(focusLineText))) {
		// refuse a declaration or empty site
		return {
			status: "refused",
			reason: "Focus on the actual call, registration or release instruction and cite nonempty control sites",
		}
	}

	// the verified finding, with its fingerprint
	const fingerprint = toInspectionFindingFingerprint({ inspectionKind, filePath, symbolName, findingType })
	const knownSecrets = findFileSecretValues(
		snapshotFiles,
		(sites ?? []).map((site) => site.path),
	)
	const inspectionFinding = {
		...fields,
		mechanism: redactInspectionSecretValues(inspectionKind, fields.mechanism, knownSecrets),
		fix: redactInspectionSecretValues(inspectionKind, fields.fix, knownSecrets),
		...performanceEvidence(sites, requiresPerformanceControlEvidence, supportingSites.length),
		findingType,
		subject,
		fixSketch: fixSketch == null ? null : redactInspectionSecretValues(inspectionKind, fixSketch, knownSecrets),
		fingerprint,
	}
	return { status: "verified", inspectionFinding }
}

/**
 * Returns a pass's findings, one for each fingerprint, where a later report replaces the earlier one's fields.
 */
export function toUniqueInspectionFindings(
	verifiedInspectionFindings: VerifiedInspectionFinding[],
): VerifiedInspectionFinding[] {
	// a map keeps each fingerprint at its first report's place and takes the last report's fields
	const inspectionFindingsByFingerprint = new Map<string, VerifiedInspectionFinding>()
	for (const inspectionFinding of verifiedInspectionFindings) {
		inspectionFindingsByFingerprint.set(inspectionFinding.fingerprint, inspectionFinding)
	}
	return [...inspectionFindingsByFingerprint.values()]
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
