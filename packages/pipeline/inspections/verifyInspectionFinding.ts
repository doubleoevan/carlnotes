// code's verification of a reported Inspection Finding against the snapshot, with no model: its fields and their
// limits, its finding type, its subject, its file, its line range, its focus line, and its symbol. a refusal returns a
// reason the model can correct, and a repeat report of a fingerprint replaces the first report's fields
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type InspectionFindingSeverity, MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KINDS,
	type InspectionFindingType,
	type InspectionSubject,
	isPerformanceControlSubject,
} from "@carlnotes/contracts/inspections"
import { toFileModulePath } from "./inspectableFiles"
import { holdsSymbolName, toFileLines, toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import {
	type CitedSite,
	type InspectionFindingReport,
	type PerformanceFindingReport,
	type QualityFindingReport,
	toCitedSites,
	toFindingReportSchema,
} from "./inspectionFindingReports"
import { isRolloutInstruction } from "./inspectionRollout"
import { isWorkerQueueLine } from "./inspectionStaticChecks"
import { findWorkspaceMemberPaths } from "./repositoryModules"
import { findFileSecretValues, redactInspectionSecretValues } from "./secretValues"
import { toLimitedSecuritySeverity, verifySecurityInspectionFinding } from "./verifySecurityInspectionFinding"

// the most lines a finding's line range may hold
const MAX_FINDING_RANGE_LINES = 200

// The model supplies additional sites. Stored evidence includes the primary citation once and all distinct additional sites.
type QualityEvidence = { sites: CitedSite[]; responsibilities?: string[]; namingEvidence?: string }
const modulePathsBySnapshot = new WeakMap<Map<string, string>, Set<string>>()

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
	if (inspectionKind !== "quality") {
		return severity
	}

	// Agent readiness is low at most and Naming and comments medium
	const subject = FINDING_TYPE_SUBJECTS[findingType]
	if (subject === "agentReadiness") {
		return "low"
	}
	if (subject === "namingAndComments" && severity !== "low") {
		return "medium"
	}

	// every other Quality subject is high at most
	return severity === "critical" ? "high" : severity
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
	// the cited sites, which Security stores here too, and the breadth that ranking reads
	qualityEvidence?: QualityEvidence | null
	rolloutWorkerSites?: (CitedSite & { symbolName?: string })[]
	affectedModules?: number
	affectedSites?: number
}

// what verification returns: the verified finding, or the reason the report is refused
export type InspectionFindingVerification =
	| { status: "verified"; inspectionFinding: VerifiedInspectionFinding }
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
	const parsedReport = toFindingReportSchema(inspectionKind).safeParse(report)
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

	// Quality and Security check their own evidence
	if (inspectionKind === "quality") {
		return verifyQuality(parsedReport.data, findingType, subject, snapshotFiles)
	}
	if (inspectionKind === "security") {
		return verifySecurityInspectionFinding(parsedReport.data, findingType, subject, snapshotFiles)
	}

	if (findingType === "deployInterruptsLongWork") {
		return verifyReleaseLocation(parsedReport.data, subject, snapshotFiles, inspectionKind)
	}
	return verifyPerformance(parsedReport.data, findingType, subject, snapshotFiles, fileText, inspectionKind)
}

// Only promote an explicit rollout in the submitted evidence. A deployment definition alone need not replace a worker.
function verifyReleaseLocation(
	report: PerformanceFindingReport,
	subject: InspectionSubject,
	files: Map<string, string>,
	kind: InspectionKind,
): InspectionFindingVerification {
	const { supportingSites = [], filePath, symbolName, startLine, endLine, focusLine } = report
	const invalid = toSupportingSiteRefusal(supportingSites, files)
	if (invalid) {
		return invalid
	}
	// use only lines explicitly submitted as evidence.
	const primary = { filePath, symbolName, startLine, endLine, focusLine }
	const line = (site: typeof primary): string =>
		(toFileLines(files.get(site.filePath) ?? "")[site.focusLine - 1] ?? "").trim()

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
	const verified = verifyPerformance(
		located,
		"deployInterruptsLongWork",
		subject,
		files,
		files.get(site.filePath) ?? "",
		kind,
	)
	// Transfer history only from supporting lines that actually register a worker.
	if (target && verified.status === "verified") {
		verified.inspectionFinding.rolloutWorkerSites = (located.supportingSites ?? [])
			.filter((support) => isWorkerQueueLine(line(support)) && !isRollout(support))
			.map((support) => ({ path: support.filePath, line: support.focusLine, symbolName: support.symbolName }))
	}
	return verified
}

// Reuse the primary verifier for every cited location. The model traces controls, not the static patterns.
function verifyPerformance(
	report: PerformanceFindingReport,
	findingType: InspectionFindingType,
	subject: InspectionSubject,
	snapshotFiles: Map<string, string>,
	fileText: string,
	inspectionKind: InspectionKind,
): InspectionFindingVerification {
	const { filePath, symbolName, fixSketch } = report
	// A new subject and its types must match in both directions. Legacy types keep their original flexibility.
	const expectedSubject = FINDING_TYPE_SUBJECTS[findingType]
	const requiresPerformanceControlEvidence = isPerformanceControlSubject(expectedSubject)
	if ((requiresPerformanceControlEvidence || isPerformanceControlSubject(subject)) && expectedSubject !== subject) {
		return { status: "refused", reason: "Wrong Performance subject for type" }
	}

	// Validate every supporting location using the same bounds and symbol check as the primary.
	const { supportingSites = [], controlCheckExplanation, ...fields } = report
	if (requiresPerformanceControlEvidence && !controlCheckExplanation) {
		return { status: "refused", reason: "Explain the applicable controls checked and why they fail on this path" }
	}
	const supportingSiteRefusal = toSupportingSiteRefusal(supportingSites, snapshotFiles)
	if (supportingSiteRefusal) {
		return supportingSiteRefusal
	}

	// Store only the verified citations in the existing encrypted field. A direct call can stand alone.
	const sites = toCitedSites(
		[fields, ...supportingSites].map((site) => ({ path: site.filePath, line: site.focusLine })),
		snapshotFiles,
	)
	// inspect the cited source line
	const focusLineText = (toFileLines(fileText)[fields.focusLine - 1] ?? "").trim()
	const functionDeclarationPattern =
		/^(?:(?:export|default|async|public|private|static)\s+)*(?:function|def|func|fn)\s+\w+\s*\([^)]*\)\s*(?:[:{;]|$)\s*$/
	// require an actionable performance location
	if (
		requiresPerformanceControlEvidence &&
		(!sites ||
			!focusLineText ||
			functionDeclarationPattern.test(focusLineText) ||
			/^[{}()[\],;]+$/.test(focusLineText) ||
			/^\s*(?:\/\/|#|\/\*|\*|(?:export\s+)?(?:const|let|class|function|import)\s+\w+\s*(?:[;{]|$))/.test(focusLineText))
	) {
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
		...(requiresPerformanceControlEvidence && sites ? { qualityEvidence: { sites } } : {}),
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

// the reason a report's range, focus line, or symbol fails its file, or null if they pass
function toLocationRefusal({
	fileText,
	report,
}: {
	fileText: string
	report: Pick<InspectionFindingReport, "filePath" | "symbolName" | "startLine" | "endLine" | "focusLine">
}): string | null {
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

// Resolve durable groups independently of the first surviving source location.
function readModuleMemberPaths(snapshotFiles: Map<string, string>): Set<string> {
	let members = modulePathsBySnapshot.get(snapshotFiles)
	if (!members) {
		members = new Set(
			findWorkspaceMemberPaths({
				treeEntries: [...snapshotFiles.keys()].map((path) => ({ path, size: 0 })),
				manifestTexts: snapshotFiles,
			}),
		)
		modulePathsBySnapshot.set(snapshotFiles, members)
	}
	return members
}

function qualifiesForGroup(
	namingEvidenceKind: QualityFindingReport["namingEvidence"],
	moduleCount: number,
	siteCount: number,
	symbol: string,
): boolean {
	if (!namingEvidenceKind || moduleCount !== 1 || symbol !== MODULE_SYMBOL_NAME) {
		return false
	}
	return siteCount >= { ordinary: 3, brokenWrittenRule: 2, contradiction: 1, unexplained: 1 }[namingEvidenceKind]
}

function verifyQuality(
	qualityFindingReport: QualityFindingReport,
	findingType: InspectionFindingType,
	subject: InspectionSubject,
	snapshotFiles: Map<string, string>,
): InspectionFindingVerification {
	const inspectionKind = "quality"
	const {
		relatedSites: additionalSites,
		responsibilities,
		namingEvidence: namingEvidenceKind,
		...fields
	} = qualityFindingReport
	// A file split and a dependency cleanup belong to the file, even when an export first drew attention.
	const { filePath, fixSketch } = fields
	const symbolName =
		findingType === "mixedResponsibilities" || findingType === "unusedDependency"
			? MODULE_SYMBOL_NAME
			: fields.symbolName
	// Validate every cited location before counting distinct sites or modules.
	if (FINDING_TYPE_SUBJECTS[findingType] !== subject) {
		return { status: "refused", reason: "Wrong Quality subject for type" }
	}
	const allCitedSites = toCitedSites(
		[{ path: filePath, line: fields.focusLine }, ...(additionalSites ?? [])],
		snapshotFiles,
	)
	if (!allCitedSites) {
		return { status: "refused", reason: "Cite nonempty lines in the snapshot" }
	}

	// a duplicate needs both copies, and a structure issue its separate responsibilities
	if (subject === "duplication" && allCitedSites.length < 2) {
		return { status: "refused", reason: "Cite both copies" }
	}
	if (subject === "structure" && new Set(responsibilities?.map((role) => role.toLowerCase())).size < 2) {
		return { status: "refused", reason: "Name the separate responsibilities and how they impede a change" }
	}
	// Use the same module boundaries as repository selection, independent of the physical anchor.
	const memberFolders = readModuleMemberPaths(snapshotFiles)
	const affectedModulePaths = new Set(allCitedSites.map(({ path }) => toFileModulePath({ path, memberFolders })))
	const affectedSiteCount = allCitedSites.length
	const affectedModuleCount = affectedModulePaths.size

	// a naming group holds enough evidence in one module
	const isNamingAndCommentsGroup = subject === "namingAndComments"
	if (
		isNamingAndCommentsGroup &&
		!qualifiesForGroup(namingEvidenceKind, affectedModuleCount, affectedSiteCount, symbolName)
	) {
		return { status: "refused", reason: "Group qualifying evidence in one module and use <module>" }
	}

	// a naming group's fingerprint names its module, so a later anchor in the module matches it
	const fingerprint = toInspectionFindingFingerprint({
		inspectionKind,
		filePath: isNamingAndCommentsGroup ? toFileModulePath({ path: filePath, memberFolders }) : filePath,
		symbolName,
		findingType,
	})
	return {
		status: "verified",
		inspectionFinding: {
			...fields,
			symbolName,
			findingType,
			subject,
			fixSketch: fixSketch ?? null,
			fingerprint,
			severity: limitedSeverity(inspectionKind, findingType, fields.severity),
			affectedSites: affectedSiteCount,
			affectedModules: affectedModuleCount,
			qualityEvidence: { sites: allCitedSites, responsibilities, namingEvidence: namingEvidenceKind },
		},
	}
}

// Check each caller or config location against the pinned snapshot.
function toSupportingSiteRefusal(
	supportingSites: NonNullable<PerformanceFindingReport["supportingSites"]>,
	snapshotFiles: Map<string, string>,
): InspectionFindingVerification | undefined {
	for (const site of supportingSites) {
		// load the supporting file
		const supportingText = snapshotFiles.get(site.filePath)
		if (supportingText === undefined) {
			return { status: "refused", reason: `the snapshot holds no file at ${site.filePath}` }
		}
		// validate the cited location
		const refusal = toLocationRefusal({ fileText: supportingText, report: site })
		if (refusal) {
			return { status: "refused", reason: refusal }
		}
	}
}
