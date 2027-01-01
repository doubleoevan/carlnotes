// Fold cross-subject reports only after verification. A finding's title, type and fingerprint can differ by subject.
import { inspectionFindingImpacts, inspectionFindingSeverities } from "@carlnotes/contracts/inspectionFindings"
import { mergeSkillEntries } from "@carlnotes/contracts/inspectionSkills"
import { forwardingOwners } from "./forwardingOwners"
import { findingDecision, type InspectionDecision } from "./inspectionDecisions"
import type { CitedSite } from "./inspectionFindingReports"
import type { SnapshotEvidence } from "./inspectionGuidanceEvidence"
import { mechanismDifference } from "./inspectionMechanisms"
import {
	combinedLimitFix,
	hasSharedLimit,
	registeredQueueName,
	repairPriority,
	sameInspectionRepair,
	separateRepairSites,
} from "./inspectionRepairs"
import { findRepeatedQueries } from "./repeatedQueries"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

function citedLines(inspectionFinding: VerifiedInspectionFinding): CitedSite[] {
	return [
		{ path: inspectionFinding.filePath, line: inspectionFinding.focusLine },
		...(inspectionFinding.qualityEvidence?.sites ?? []),
	]
}

function siteKey({ path, line }: CitedSite): string {
	return JSON.stringify([path, line])
}

function compareInspectionFindingStrength(first: VerifiedInspectionFinding, second: VerifiedInspectionFinding): number {
	// Prefer the higher verified severity and impact, then a direct code issue over general guidance.
	return (
		inspectionFindingSeverities.indexOf(first.severity) - inspectionFindingSeverities.indexOf(second.severity) ||
		inspectionFindingImpacts.indexOf(first.impact) - inspectionFindingImpacts.indexOf(second.impact) ||
		Number(first.subject === "agentReadiness") - Number(second.subject === "agentReadiness") ||
		first.fingerprint.localeCompare(second.fingerprint)
	)
}

/**
 * Returns the higher severity and impact of two findings, and whether one of them is on the hot path.
 */
export function toHigherPriority(
	first: InspectionFindingPriority,
	second: InspectionFindingPriority,
): InspectionFindingPriority {
	return {
		severity: inspectionFindingSeverities.find((level) => level === first.severity || level === second.severity),
		impact: inspectionFindingImpacts.find((level) => level === first.impact || level === second.impact),
		isOnHotPath: first.isOnHotPath || second.isOnHotPath,
	}
}

function withRelatedSubject(
	primary: VerifiedInspectionFinding,
	related: VerifiedInspectionFinding,
): VerifiedInspectionFinding {
	// keep the stronger finding and each citation once
	const originalCitations = citedLines(primary)
	const primarySiteCount = primary.qualityEvidence?.primarySiteCount ?? new Set(originalCitations.map(siteKey)).size
	const allCitations = [...originalCitations, ...citedLines(related)]
	const sites = [...new Map(allCitations.map((site) => [siteKey(site), site])).values()]
	const subjects = new Set([
		...(primary.qualityEvidence?.relatedSubjects ?? []),
		related.subject,
		...(related.qualityEvidence?.relatedSubjects ?? []),
	])
	subjects.delete(primary.subject)
	return {
		...primary,
		...(related.skillEntries?.length
			? { skillEntries: mergeSkillEntries(primary.skillEntries, related.skillEntries) }
			: {}),
		...(hasSharedLimit(primary, related) ? { fix: combinedLimitFix(primary, related) } : {}),
		mergedFingerprints: [
			...new Set([
				...(primary.mergedFingerprints ?? []),
				related.fingerprint,
				...(related.mergedFingerprints ?? []),
			]).difference(new Set([primary.fingerprint])),
		],
		affectedSites: sites.length,
		affectedModules: Math.max(primary.affectedModules ?? 1, related.affectedModules ?? 1),
		qualityEvidence: { ...primary.qualityEvidence, sites, primarySiteCount, relatedSubjects: [...subjects].sort() },
	}
}

type InspectionFindingPriority = Partial<Pick<VerifiedInspectionFinding, "severity" | "impact" | "isOnHotPath">>

type Evidence = {
	report: VerifiedInspectionFinding
	verifiedSiteKeys: Set<string>
	mentionedSiteKeys: Set<string>
}

// keep the primary report's own verified sites distinct from explicit references in its explanation
function originalEvidence(report: VerifiedInspectionFinding): Evidence {
	const keys = new Set(citedLines(report).map(siteKey))
	const verifiedSiteKeys = new Set([...keys].slice(0, report.qualityEvidence?.primarySiteCount))
	const mentionedSiteKeys = new Set<string>()
	// match an inline path only against a real location verified on the other report
	for (const [, path, line] of report.mechanism.matchAll(/(?:^|[\s("'\x60])([\w./-]+\.\w+):(\d+)\b/g)) {
		if (path && line) {
			mentionedSiteKeys.add(siteKey({ path, line: Number(line) }))
		}
	}
	return { report, verifiedSiteKeys, mentionedSiteKeys }
}

function countSharedSites(first: Evidence, second: Evidence): number {
	// never infer an overlap from two prose references alone
	const commonSiteKeys = first.verifiedSiteKeys.intersection(second.verifiedSiteKeys)
	return commonSiteKeys
		.union(first.verifiedSiteKeys.intersection(second.mentionedSiteKeys))
		.union(second.verifiedSiteKeys.intersection(first.mentionedSiteKeys)).size
}

function comparisonDecision(
	stronger: VerifiedInspectionFinding,
	other: VerifiedInspectionFinding,
	reason: string | undefined,
): InspectionDecision {
	const { filePath, focusLine: line, fingerprint, findingType } = other
	return {
		...findingDecision(
			stronger,
			"comparison",
			reason ? "separate" : "merged",
			reason ?? "The cited evidence overlaps and the mechanisms describe the same discrepancy.",
		),
		other: { filePath, line, fingerprint, findingType },
	}
}

function compareOwners(
	first: VerifiedInspectionFinding,
	second: VerifiedInspectionFinding,
	queues: ReadonlyMap<VerifiedInspectionFinding, string | undefined>,
): number {
	if (first.findingType === "duplicateLogic" && second.findingType === "duplicateLogic") {
		return first.filePath.localeCompare(second.filePath) || first.focusLine - second.focusLine
	}
	// Keep the operation as the primary location when its effects are reported separately.
	return (
		repairPriority(first, queues.get(first)) - repairPriority(second, queues.get(second)) ||
		compareInspectionFindingStrength(first, second)
	)
}

function repairDifference(
	compareRepairs: boolean,
	original: VerifiedInspectionFinding,
	primary: VerifiedInspectionFinding,
	report: VerifiedInspectionFinding,
	shared: number,
	queue?: string,
	forwarded = false,
): string | undefined {
	// Compare original sites before any cross-subject references were attached.
	if (forwarded || (compareRepairs && sameInspectionRepair(original, report, shared, queue))) {
		return
	}
	// Similar wording about scale cannot establish that paging also bounds concurrent dispatch.
	if (
		compareRepairs &&
		[original.findingType, report.findingType].includes("unboundedFanOut") &&
		[original.findingType, report.findingType].includes("unboundedQuery")
	) {
		return "The page and concurrency limits require independent changes."
	}
	// Preserve the existing checks for other combinations.
	return separationReason(primary, report, shared)
}

/** Merges reports using only their original observations. Added citations never join a third issue. */
export function mergeInspectionEvidence(
	reports: VerifiedInspectionFinding[],
	decisions?: InspectionDecision[],
	compareRepairs = false,
	snapshot?: ReadonlyMap<string, string>,
	mapFilesByPath?: SnapshotEvidence["mapFilesByPath"],
): VerifiedInspectionFinding[] {
	// Merge independent observations first. Advice cannot retire a stronger or earlier finding.
	const additions = reports.filter((report) => report.fromSkill)
	if (additions.length) {
		const ordinary = mergeInspectionEvidence(
			reports.filter((report) => !report.fromSkill),
			decisions,
			compareRepairs,
			snapshot,
			mapFilesByPath,
		)
		return [...ordinary, ...additions]
	}
	return mergeOrdinary(reports, decisions, compareRepairs, snapshot, mapFilesByPath)
}
function mergeOrdinary(
	reports: VerifiedInspectionFinding[],
	decisions: InspectionDecision[] | undefined,
	compareRepairs: boolean,
	snapshot?: ReadonlyMap<string, string>,
	mapFilesByPath?: SnapshotEvidence["mapFilesByPath"],
): VerifiedInspectionFinding[] {
	// group the original evidence by file and line
	const evidenceBySite = new Map<string, Evidence[]>()
	const keptInspectionFindings = new Map<VerifiedInspectionFinding, VerifiedInspectionFinding>()
	const { originals, sorted, queues, owners } = orderReports(reports, compareRepairs, snapshot, mapFilesByPath)
	for (const report of sorted) {
		const evidence = originalEvidence(report)
		const keys = evidence.verifiedSiteKeys.union(evidence.mentionedSiteKeys)
		const owner = owners.get(report)
		// compare each overlapping pair and preserve why independent fixes remained separate
		let matchingInspectionFinding: VerifiedInspectionFinding | undefined
		for (const { candidate, sharedSiteCount } of listOverlaps({ evidence, siteKeys: keys, owner, evidenceBySite })) {
			const primary = keptInspectionFindings.get(candidate.report) ?? candidate.report
			const reason = repairDifference(
				compareRepairs,
				candidate.report,
				primary,
				report,
				sharedSiteCount,
				queues.get(candidate.report),
				candidate.report === owner,
			)
			decisions?.push(comparisonDecision(candidate.report, report, reason))
			if (!reason) {
				matchingInspectionFinding = candidate.report
				break
			}
		}
		// preserve the stronger identity without indexing its added citations
		if (matchingInspectionFinding) {
			const keptInspectionFinding = keptInspectionFindings.get(matchingInspectionFinding) ?? matchingInspectionFinding
			keptInspectionFindings.set(matchingInspectionFinding, {
				...withRelatedSubject(keptInspectionFinding, report),
				// an owner was not chosen by its severity
				...(matchingInspectionFinding === owner ? toHigherPriority(keptInspectionFinding, report) : {}),
			})
			continue
		}
		// keep independent findings in their original order
		keptInspectionFindings.set(report, report)
		for (const key of keys) {
			evidenceBySite.getOrInsertComputed(key, () => []).push(evidence)
		}
	}
	return originals.flatMap((report) => keptInspectionFindings.get(report) ?? [])
}

// the kept evidence that shares a verified line with a report. the evidence of the report's owner needs no shared line
function listOverlaps({
	evidence,
	siteKeys,
	owner,
	evidenceBySite,
}: {
	evidence: Evidence
	siteKeys: ReadonlySet<string>
	owner: VerifiedInspectionFinding | undefined
	evidenceBySite: ReadonlyMap<string, Evidence[]>
}): { candidate: Evidence; sharedSiteCount: number }[] {
	const ownerKeys = owner ? [siteKey({ path: owner.filePath, line: owner.focusLine })] : []
	const candidates = new Set([...siteKeys, ...ownerKeys].flatMap((key) => evidenceBySite.get(key) ?? []))
	return [...candidates]
		.map((candidate) => ({ candidate, sharedSiteCount: countSharedSites(candidate, evidence) }))
		.filter(({ candidate, sharedSiteCount }) => sharedSiteCount > 0 || candidate.report === owner)
}

function orderReports(
	reports: VerifiedInspectionFinding[],
	compareRepairs: boolean,
	snapshot?: ReadonlyMap<string, string>,
	mapFilesByPath?: SnapshotEvidence["mapFilesByPath"],
): {
	originals: VerifiedInspectionFinding[]
	sorted: VerifiedInspectionFinding[]
	queues: Map<VerifiedInspectionFinding, string | undefined>
	owners: Map<VerifiedInspectionFinding, VerifiedInspectionFinding>
} {
	const originals = compareRepairs ? separateRepairSites(reports) : reports
	const queues = new Map(originals.map((row) => [row, compareRepairs ? registeredQueueName(row, snapshot) : undefined]))
	// Visit an operation before reports from callers that delegate to it.
	const forwardedReports = forwardingOwners(originals, compareRepairs ? snapshot : undefined)
	const repeatedQueries =
		snapshot && mapFilesByPath
			? findRepeatedQueries(originals, { snapshotFiles: snapshot, mapFilesByPath })
			: new Map<VerifiedInspectionFinding, VerifiedInspectionFinding>()
	const owners = new Map([...forwardedReports, ...repeatedQueries])
	// A report can forward to a caller of a query. Send it to the query.
	for (const [caller, owner] of owners) {
		owners.set(caller, repeatedQueries.get(owner) ?? owner)
	}
	const sorted = originals.toSorted(
		compareRepairs
			? (first, second) =>
					Number(owners.has(first)) - Number(owners.has(second)) || compareOwners(first, second, queues)
			: compareInspectionFindingStrength,
	)
	return { originals, sorted, queues, owners }
}
// preserve distinct reports within one subject, including subjects already represented by a merge
function separationReason(
	primary: VerifiedInspectionFinding,
	report: VerifiedInspectionFinding,
	sharedSiteCount: number,
): string | undefined {
	if (primary.subject === report.subject) {
		return "Both reports belong to the same subject and have distinct identities."
	}
	// keep a second issue from the same related subject independent
	if (primary.qualityEvidence?.relatedSubjects?.includes(report.subject)) {
		return "A separate report from this subject is already represented."
	}
	return mechanismDifference(primary.mechanism, report.mechanism, sharedSiteCount)
}
