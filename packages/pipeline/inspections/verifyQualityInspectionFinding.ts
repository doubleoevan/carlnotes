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
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { type QualityFindingReport, toCitedSites } from "./inspectionFindingReports"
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
	return findingType === "mixedResponsibilities" || findingType === "unusedDependency"
}

// the snapshot's workspace member folders, found once for each snapshot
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

/**
 * Verifies a Quality report's evidence and returns the finding or a reason to correct the report.
 */
export function verifyQualityInspectionFinding(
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
		...reportFields
	} = qualityFindingReport
	// a file split and a dependency cleanup belong to the file, even if an export first drew attention
	const { filePath, fixSketch } = reportFields
	const symbolName = isFileFindingType(findingType) ? MODULE_SYMBOL_NAME : reportFields.symbolName
	// refuse a wrong subject for the type. validate every cited location before counting distinct sites or modules
	if (FINDING_TYPE_SUBJECTS[findingType] !== subject) {
		return { status: "refused", reason: "Wrong Quality subject for type" }
	}
	const allCitedSites = toCitedSites(
		[{ path: filePath, line: reportFields.focusLine }, ...(additionalSites ?? [])],
		snapshotFiles,
	)
	if (!allCitedSites) {
		return { status: "refused", reason: "Cite nonempty lines in the snapshot" }
	}

	// a duplicate needs both copies
	if (subject === "duplication" && allCitedSites.length < 2) {
		return { status: "refused", reason: "Cite both copies" }
	}
	// a Structure finding needs its separate responsibilities
	if (
		subject === "structure" &&
		new Set(responsibilities?.map((responsibility) => responsibility.toLowerCase())).size < 2
	) {
		return { status: "refused", reason: "Name the separate responsibilities and how they impede a change" }
	}
	// use the same module boundaries as repository selection. the boundaries do not depend on the cited file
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

	// a naming group's fingerprint names its module. a later anchor in the module matches the fingerprint
	const fingerprint = toInspectionFindingFingerprint({
		inspectionKind,
		filePath: isNamingAndCommentsGroup ? toFileModulePath({ path: filePath, memberFolders }) : filePath,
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
