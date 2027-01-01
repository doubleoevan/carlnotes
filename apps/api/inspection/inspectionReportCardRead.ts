// Compare the latest two publications only if their graded areas and their score formula match.
// The route and read_inspection_report_card check Topic access before this read.

import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import {
	haveComparableInspectionScores,
	INSPECTION_COVERAGE_PAGE_SIZE,
	type InspectionCoveragePage,
	type InspectionReportCard,
	inspectionModelNote,
	inspectionSkipNote,
	toInspectionCoverageGroups,
	toInspectionScoreChange,
	toOpenCount,
	toUnresolvedLeadsText,
} from "@carlnotes/contracts/inspectionReportCards"
import type { InspectionSkill } from "@carlnotes/contracts/inspectionSkills"
import { type InspectionGap, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { packageSkill, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { SITE_URL } from "@carlnotes/contracts/site"
import { db } from "@carlnotes/db"
import { publishedReportFilter } from "@carlnotes/db/inspectionReports"
import { publicInspectionSkills } from "@carlnotes/db/packageSkills"
import { inspections } from "@carlnotes/db/schema/inspections"
import { toShownReportCard } from "@carlnotes/pipeline/inspections/missedInspectionChecks"
import { toVersionRules } from "@carlnotes/pipeline/inspections/packageVersions"
import { and, desc, eq, isNotNull, or } from "drizzle-orm"

// the report cards a score's change compares: the latest and the one before
const COMPARED_REPORT_CARD_COUNT = 2

/**
 * Reads an inspection Topic's latest report card with its score's change, or null if no Inspection stored one.
 */
export async function readInspectionReportCard(topicId: string): Promise<InspectionReportCard | null> {
	return (await readLatestInspectionReport(topicId))?.reportCard ?? null
}

/**
 * Returns the latest published report and compares grades only for matching coverage and one score formula.
 */
export async function readLatestInspectionReport(
	topicId: string,
): Promise<{ inspectionId: string; reportCard: InspectionReportCard } | null> {
	// the Topic's latest two Inspections that stored a report card
	const publishedInspections = await db
		.select({
			reportCard: inspections.reportCard,
			skillsUsed: inspections.skillsUsed,
			inspectedLineCount: inspections.inspectedLineCount,
			findingsWrittenAt: inspections.findingsWrittenAt,
			inspectionId: inspections.id,
			metrics: inspections.recoveryMetrics,
		})
		.from(inspections)
		.where(publishedReportFilter(topicId))
		.orderBy(desc(inspections.startedAt))
		.limit(COMPARED_REPORT_CARD_COUNT)

	// the latest report card without its merged findings, and its score's change against the one before
	const [latest, previous] = publishedInspections
	if (!latest?.reportCard) {
		return null
	}
	const { mergedFindings: _mergedFindings, ...reportCard } = latest.reportCard
	// Keep the historical version and commit even when the public Topic has been withdrawn.
	const use = latest.skillsUsed
	const assignments = await publicInspectionSkills(use?.skills.map((skill) => skill.skillTopicId) ?? [])
	const skillsUsed = use?.skills.toSorted(compareSkills).map((skill) => {
		const identity = packageSkill.safeParse({ registry: skill.registry, name: skill.packageName })
		const { skillTopicUrl: _url, ...saved } = skill
		// Suppress links to withdrawn and reassigned Topics.
		if (!identity.success || assignments.get(skill.skillTopicId) !== skillPackageKey(identity.data)) {
			return saved
		}
		return { ...saved, skillTopicUrl: `${SITE_URL}/topics/${encodeURIComponent(skill.skillTopicId)}` }
	})
	return {
		inspectionId: latest.inspectionId,
		reportCard: {
			...toShownReportCard(reportCard, latest.metrics),
			...(skillsUsed?.length ? { skillsUsed } : {}),
			...(use?.incomplete ? { incompleteSkillReview: true } : {}),
			...(use?.unknownVersions ? { unknownPackageVersions: use.unknownVersions } : {}),
			modelNote: inspectionModelNote(latest.metrics),
			skipNote: inspectionSkipNote(latest.metrics),
			scoreChange:
				reportCard.score === null
					? null
					: toInspectionScoreChange(
							reportCard.score,
							previous?.reportCard && haveComparableInspectionScores(reportCard, previous.reportCard)
								? previous.reportCard.score
								: null,
						),
			openCount: reportCard.issueCount ?? toOpenCount(reportCard.severityCounts),
			inspectedLineCount: latest.inspectedLineCount ?? 0,
			gradedAt: (latest.findingsWrittenAt ?? new Date()).toISOString(),
		},
	}
}

/** Load one authorized page of the current report independently of the most recent grade. */
export async function readInspectionCoverage(
	topicId: string,
	offset: number,
): Promise<{
	inspectionId: string
	coverage?: InspectionCoveragePage
} | null> {
	// Only a committed report may expose omitted paths.
	const [latestInspection] = await db
		.select({
			inspectionId: inspections.id,
			gaps: inspections.reportGaps,
			isPassStoppedAtBudget: inspections.isPassStoppedAtBudget,
			reasons: inspections.readReasons,
			usage: inspections.findingUsage,
			status: inspections.status,
			written: inspections.findingsWrittenAt,
		})
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				or(
					eq(inspections.status, "succeeded"),
					and(eq(inspections.status, "running"), isNotNull(inspections.reportCard)),
				),
			),
		)
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
		.limit(1)
	if (!latestInspection) {
		return null
	}
	// recognize incomplete reports from earlier releases.
	const gaps = latestInspection.gaps ?? []
	// A completed comparison can still be recording its episode.
	if (
		latestInspection.status === "running" &&
		!latestInspection.written &&
		!gaps.some((gap) => gap.reason === "provider")
	) {
		gaps.push({ reason: "provider" })
	}
	// Recover the old flag when there is no detailed reason.
	if (!gaps.length && latestInspection.isPassStoppedAtBudget) {
		gaps.push({ reason: "budget" })
	}
	if (!gaps.length && latestInspection.reasons?.includes("incomplete")) {
		gaps.push({ reason: "subject" })
	}
	// keep a complete report free of empty coverage fields.
	if (!gaps.length && !latestInspection.usage?.unresolvedLeads) {
		return { inspectionId: latestInspection.inspectionId }
	}

	// send a bounded slice even when the tree contains many omitted files.
	return {
		inspectionId: latestInspection.inspectionId,
		coverage: toInspectionCoveragePage(
			latestInspection.inspectionId,
			toLabeledCoverageGroups(gaps, latestInspection.usage),
			offset,
		),
	}
}

// a group of the coverage list: the label that a reader sees, and the areas, files or packages under it
type LabeledCoverageGroup = { label: string; items?: string[] }

// label each group of the coverage list. leads without a verdict change neither the grade nor the baseline
function toLabeledCoverageGroups(gaps: InspectionGap[], usage: InspectionFindingUsage | null): LabeledCoverageGroup[] {
	const coverageGroups = toInspectionCoverageGroups(gaps, usage)
	const labeledCoverageGroups: LabeledCoverageGroup[] = coverageGroups.map(({ reason, items }) => ({
		label: inspectionGapLabels[reason] ?? "Read incomplete",
		items,
	}))

	// show those leads on their own if no area is unfinished. otherwise they stand above the unfinished areas
	if (usage?.unresolvedLeads && !coverageGroups.some(({ reason }) => reason === "subject")) {
		labeledCoverageGroups.unshift({ label: toUnresolvedLeadsText(usage.unresolvedLeads) })
	}
	return labeledCoverageGroups
}

function toInspectionCoveragePage(
	inspectionId: string,
	coverageGroups: LabeledCoverageGroup[],
	offset: number,
): InspectionCoveragePage {
	const lines: InspectionCoveragePage["lines"] = []
	let total = 0
	for (const { label, items } of coverageGroups) {
		// skip whole groups outside this page and count a group without items once.
		const groupStartOffset = total
		total += items?.length || 1
		if (total <= offset || lines.length >= INSPECTION_COVERAGE_PAGE_SIZE) {
			continue
		}
		// visit only the items this page will show.
		const end = Math.min(total, offset + INSPECTION_COVERAGE_PAGE_SIZE)
		for (let index = Math.max(groupStartOffset, offset); index < end; index++) {
			lines.push({ reason: label, item: items?.[index - groupStartOffset] })
		}
	}
	return { id: inspectionId, lines, offset, total }
}

/** Keep the proof count out of every anonymous response. */
export function visibleReportCard(reportCard: InspectionReportCard, isSignedIn: boolean): InspectionReportCard {
	if (isSignedIn) {
		return reportCard
	}
	const { fixedWithProofTestCount: _privateCount, ...publicFields } = reportCard
	return publicFields
}

// Keep historical versions in registry order even after a Skill Topic is withdrawn.
function compareSkills(first: InspectionSkill, second: InspectionSkill) {
	const byPackage = first.registry.localeCompare(second.registry) || first.packageName.localeCompare(second.packageName)
	if (byPackage) {
		return byPackage
	}
	// Read legacy records even when the registry is no longer supported.
	const identity = packageSkill.safeParse({ registry: first.registry, name: first.packageName })
	if (!identity.success) {
		return first.installedPackageVersion.localeCompare(second.installedPackageVersion)
	}
	return (
		toVersionRules(identity.data.registry).compareVersions(
			first.installedPackageVersion,
			second.installedPackageVersion,
		) || first.commit.localeCompare(second.commit)
	)
}

// Keep encrypted Skill history outside the public badge query.
export async function readInspectionBadgeScore(topicId: string) {
	const [latest] = await db
		.select({ reportCard: inspections.reportCard })
		.from(inspections)
		.where(publishedReportFilter(topicId))
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	// Keep the issue count on partial reports without a numeric grade.
	const card = latest?.reportCard
	if (!card) {
		return null
	}
	return {
		score: card.score,
		isPartial: card.isPartial,
		openCount: card.issueCount ?? toOpenCount(card.severityCounts),
	}
}
