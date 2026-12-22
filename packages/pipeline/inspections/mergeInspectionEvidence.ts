// Fold cross-subject reports only after verification. A finding's title, type and fingerprint can differ by subject.
import { inspectionFindingImpacts, inspectionFindingSeverities } from "@carlnotes/contracts/inspectionFindings"
import { findingDecision, type InspectionDecision } from "./inspectionDecisions"
import type { CitedSite } from "./inspectionFindingReports"
import { mechanismDifference } from "./inspectionMechanisms"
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
		mergedFingerprints: [
			...new Set([...(primary.mergedFingerprints ?? []), related.fingerprint, ...(related.mergedFingerprints ?? [])]),
		],
		affectedSites: sites.length,
		affectedModules: Math.max(primary.affectedModules ?? 1, related.affectedModules ?? 1),
		qualityEvidence: { ...primary.qualityEvidence, sites, primarySiteCount, relatedSubjects: [...subjects].sort() },
	}
}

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

/** Merges reports using only their original observations. Added citations never join a third issue. */
export function mergeInspectionEvidence(
	reports: VerifiedInspectionFinding[],
	decisions?: InspectionDecision[],
): VerifiedInspectionFinding[] {
	// group the original evidence by file and line
	const evidenceBySite = new Map<string, Evidence[]>()
	const keptInspectionFindings = new Map<VerifiedInspectionFinding, VerifiedInspectionFinding>()
	for (const report of reports.toSorted(compareInspectionFindingStrength)) {
		const evidence = originalEvidence(report)
		const keys = evidence.verifiedSiteKeys.union(evidence.mentionedSiteKeys)
		const overlappingEvidence = new Set([...keys].flatMap((key) => evidenceBySite.get(key) ?? []))
		// compare each overlapping pair and preserve why independent fixes remained separate
		let matchingInspectionFinding: VerifiedInspectionFinding | undefined
		for (const candidate of overlappingEvidence) {
			const sharedSiteCount = countSharedSites(candidate, evidence)
			if (!sharedSiteCount) {
				continue
			}
			// explain only verified overlaps
			const primary = keptInspectionFindings.get(candidate.report) ?? candidate.report
			const reason = separationReason(primary, report, sharedSiteCount)
			decisions?.push(comparisonDecision(candidate.report, report, reason))
			if (!reason) {
				matchingInspectionFinding = candidate.report
				break
			}
		}
		// preserve the stronger identity without indexing its added citations
		if (matchingInspectionFinding) {
			const keptInspectionFinding = keptInspectionFindings.get(matchingInspectionFinding) ?? matchingInspectionFinding
			keptInspectionFindings.set(matchingInspectionFinding, withRelatedSubject(keptInspectionFinding, report))
			continue
		}
		// keep independent findings in their original order
		keptInspectionFindings.set(report, report)
		for (const key of keys) {
			evidenceBySite.getOrInsertComputed(key, () => []).push(evidence)
		}
	}
	return reports.flatMap((report) => keptInspectionFindings.get(report) ?? [])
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
