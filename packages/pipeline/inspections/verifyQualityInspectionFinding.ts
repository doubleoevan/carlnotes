// code's check of a Quality report's evidence against the snapshot with no model.
// the check covers the subject and its severity limit, the cited sites and their modules and a naming group's evidence
import type { InspectionFindingSeverity } from "@carlnotes/contracts/inspectionFindings"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import {
	FINDING_TYPE_SUBJECTS,
	type InspectionFindingType,
	type InspectionSubject,
} from "@carlnotes/contracts/inspections"
import { toFileModulePath } from "./inspectableFiles"
import { moduleGuideEntry } from "./inspectionAgentReadiness"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { type CitedSite, type QualityFindingReport, toCitedSites } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { findWorkspaceMemberPaths } from "./repositoryModules"
import type { InspectionFindingVerification } from "./verifyInspectionFinding"

// each snapshot's workspace member folders, found once
const modulePathsBySnapshot = new WeakMap<Map<string, string>, Set<string>>()

/**
 * Returns a Quality severity within its subject's limit.
 */
export function toLimitedQualitySeverity(
	findingType: InspectionFindingType,
	severity: InspectionFindingSeverity,
): InspectionFindingSeverity {
	// Agent readiness is low at most. Naming and comments is medium at most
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

/**
 * Checks whether a type's finding belongs to a whole file and is stored under <module> no matter which symbol it names.
 */
export function isFileFindingType(findingType: InspectionFindingType): boolean {
	return (
		findingType === "moduleNamingAndComments" ||
		findingType === "mixedResponsibilities" ||
		findingType === "unusedDependency" ||
		findingType === "missingModuleAgentGuidance"
	)
}

// the snapshot's workspace member folders, found once for each snapshot
export function readModuleMemberPaths(snapshotFiles: Map<string, string>): Set<string> {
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

// explain the precise grouping constraint without counting a repeated citation twice
function namingGroupRefusal(
	kind: QualityFindingReport["namingEvidence"],
	sites: CitedSite[],
	memberFolders: Set<string>,
	modulePath: string,
): Extract<InspectionFindingVerification, { status: "refused" }> | undefined {
	// name every other path so a correction can keep the evidence for this module
	const paths = new Set(sites.map(({ path }) => path))
	const pathsOutsideModule = [...paths].filter((path) => toFileModulePath({ path, memberFolders }) !== modulePath)
	if (pathsOutsideModule.length) {
		return {
			status: "refused",
			reason: `Cited paths outside module ${modulePath}: ${pathsOutsideModule.join(", ")}`,
			failedRule: "citationOutsideModule",
		}
	}
	if (!kind) {
		return {
			status: "refused",
			reason: "Missing namingEvidence. Specify ordinary, brokenWrittenRule, contradiction or unexplained.",
			failedRule: "missingNamingEvidence",
		}
	}
	// count only verified sites in this module
	const requiredSiteCount = { ordinary: 3, brokenWrittenRule: 2, contradiction: 1, unexplained: 1 }[kind]
	if (sites.length < requiredSiteCount) {
		return {
			status: "refused",
			requiredNamingSites: requiredSiteCount,
			reason: `${kind} requires ${requiredSiteCount} distinct cited lines in module ${modulePath}. Found ${sites.length}, missing ${requiredSiteCount - sites.length}.`,
			failedRule: "tooFewNamingExamples",
		}
	}
}

// Use only a verified entry already cited by the reviewer. Keep every other site as evidence.
function guideLocation(
	report: QualityFindingReport,
	sites: CitedSite[],
	snapshotFiles: Map<string, string>,
	mapFilesByPath?: ReadonlyMap<string, InspectionRepositoryMapFile>,
): QualityFindingReport {
	if (report.findingType !== "missingModuleAgentGuidance" || !mapFilesByPath || sites.length < 2) {
		return report
	}
	// Select an equivalent entry without moving unrelated findings or fabricating a location.
	const entry = moduleGuideEntry(mapFilesByPath, snapshotFiles, report.filePath)
	const index = sites.findIndex((site) => site.path === entry)
	const primary = sites[index]
	if (!primary || index <= 0) {
		return report
	}
	// Move the range and the evidence together before computing the fingerprint.
	sites.splice(index, 1)
	sites.unshift(primary)
	return { ...report, filePath: primary.path, startLine: primary.line, focusLine: primary.line, endLine: primary.line }
}

/**
 * Verifies a Quality report's evidence and returns the finding or a reason to correct the report.
 */
export function verifyQualityInspectionFinding(
	qualityFindingReport: QualityFindingReport,
	findingType: InspectionFindingType,
	subject: InspectionSubject,
	snapshotFiles: Map<string, string>,
	mapFilesByPath?: ReadonlyMap<string, InspectionRepositoryMapFile>,
): InspectionFindingVerification {
	const inspectionKind = "quality"
	const {
		relatedSites: additionalSites,
		responsibilities,
		namingEvidence: namingEvidenceKind,
		...submitted
	} = qualityFindingReport
	// refuse a wrong subject for the type. validate every cited location before counting distinct sites or modules
	if (FINDING_TYPE_SUBJECTS[findingType] !== subject) {
		return { status: "refused", reason: "Wrong Quality subject for type", failedRule: "wrongSubject" }
	}
	const citedSites = [{ path: submitted.filePath, line: submitted.focusLine }, ...(additionalSites ?? [])]
	const allCitedSites = toCitedSites(citedSites, snapshotFiles)
	if (!allCitedSites) {
		// point at the missing or empty evidence without copying source text
		const missingSites = citedSites.filter((site) => !toCitedSites([site], snapshotFiles))
		return {
			status: "refused",
			reason: `Missing nonempty snapshot lines at ${missingSites.map((site) => `${site.path}:${site.line}`).join(", ")}`,
			failedRule: "emptyCitation",
		}
	}

	// Anchor file and module issues consistently before deriving their identity.
	const reportFields = guideLocation(submitted, allCitedSites, snapshotFiles, mapFilesByPath)
	const { filePath, fixSketch } = reportFields
	const symbolName = isFileFindingType(findingType) ? MODULE_SYMBOL_NAME : reportFields.symbolName

	// a duplicate needs both copies
	if (subject === "duplication" && allCitedSites.length < 2) {
		return { status: "refused", reason: "Cite both copies", failedRule: "missingSecondCopy" }
	}
	// a Structure finding needs its separate responsibilities
	if (
		subject === "structure" &&
		new Set(responsibilities?.map((responsibility) => responsibility.toLowerCase())).size < 2
	) {
		return {
			status: "refused",
			reason: "Name the separate responsibilities and how they impede a change",
			failedRule: "missingResponsibilities",
		}
	}
	// use the same module boundaries as repository selection. the boundaries do not depend on the cited file
	const memberFolders = readModuleMemberPaths(snapshotFiles)
	const affectedModulePaths = new Set(allCitedSites.map(({ path }) => toFileModulePath({ path, memberFolders })))
	const affectedSiteCount = allCitedSites.length
	const affectedModuleCount = affectedModulePaths.size

	// normalize a naming group only after validating all of its evidence
	const isNamingAndCommentsGroup = subject === "namingAndComments"
	const modulePath = toFileModulePath({ path: filePath, memberFolders })
	if (isNamingAndCommentsGroup) {
		const refusal = namingGroupRefusal(namingEvidenceKind, allCitedSites, memberFolders, modulePath)
		if (refusal) {
			return refusal
		}
	}

	// a naming group's fingerprint names its module. a later anchor in the module matches the fingerprint
	const fingerprint = toInspectionFindingFingerprint({
		inspectionKind,
		filePath: isNamingAndCommentsGroup ? modulePath : filePath,
		symbolName,
		findingType,
	})
	return {
		status: "verified",
		inspectionFinding: {
			...reportFields,
			symbolName,
			findingType,
			subject,
			fixSketch: fixSketch ?? null,
			fingerprint,
			severity: toLimitedQualitySeverity(findingType, reportFields.severity),
			affectedSites: affectedSiteCount,
			affectedModules: affectedModuleCount,
			qualityEvidence: { sites: allCitedSites, responsibilities, namingEvidence: namingEvidenceKind },
		},
	}
}
