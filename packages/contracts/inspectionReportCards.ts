// an inspection's report card: the scores an Inspection stores of what it verified, overall and for each subject, the
// trend against the Inspection before, and the shapes of its reads. code computes every number, and no model does

import { z } from "zod"
import type { InspectionFindingUsage } from "./inspectionFindings"
import { packageCoverageGap } from "./inspectionPackageChanges"
import { isPublicInspectionModelId } from "./inspectionProviders"
import {
	INSPECTION_SUBJECT_NAMES,
	type InspectionGap,
	type InspectionSubject,
	inspectionGapLabels,
	inspectionSubjectDisplay,
} from "./inspections"

// a score as a percent to two decimals, and a count of findings
const inspectionScore = z.number().min(0).max(100)
const findingCount = z.number().int().nonnegative()

// the counted open findings of each severity
const inspectionSeverityCounts = z.object({
	critical: findingCount,
	high: findingCount,
	medium: findingCount,
	low: findingCount,
})
export type InspectionSeverityCounts = z.infer<typeof inspectionSeverityCounts>

// one subject's score and its counted open findings by severity, as an Inspection stores them
const storedSubjectGrade = z.object({
	subject: inspectionSubjectDisplay,
	score: inspectionScore,
	severityCounts: inspectionSeverityCounts,
})

// the version of the formula that turns findings and lines into a score. a card without one used the first formula
export const INSPECTION_SCORE_FORMULA_VERSION = 2

// a report card as an Inspection stores it: the overall score and counts, the findings its comparison confirmed fixed,
// the findings dismissed, and each subject's row
export const storedInspectionReportCard = z.object({
	score: inspectionScore.nullable(),
	scoreFormulaVersion: z.number().int().positive().optional(),
	issueCount: findingCount.optional(),
	isPartial: z.boolean().optional(),
	coverageLabel: z.string().optional(),
	severityCounts: inspectionSeverityCounts,
	fixedCount: findingCount,
	fixedWithProofTestCount: findingCount.optional(),
	dismissedCount: findingCount,
	subjects: z.array(storedSubjectGrade),
	ungradedSubjects: z
		.array(
			z.object({
				subject: inspectionSubjectDisplay,
				reason: z.enum(["noEvidence", "incomplete"]),
			}),
		)
		.optional(),
	// each finding that repeats another one, by its id, with the id of the finding that the counts and the lists keep
	mergedFindings: z.record(z.string(), z.string()).optional(),
})
export type StoredInspectionReportCard = z.infer<typeof storedInspectionReportCard>

// one subject's row of the report card, as stored and as the read returns it
export type InspectionReportCardSubject = z.infer<typeof storedSubjectGrade>

// the latest report card as the read returns it, with its score's change since the one before in percentage points,
// null if there is none to compare, the open count, the lines it graded, and when its Inspection wrote it
import { inspectionSkill } from "./inspectionSkills"

const inspectionReportCard = storedInspectionReportCard.omit({ mergedFindings: true }).extend({
	skillsUsed: z.array(inspectionSkill).optional(),
	unknownPackageVersions: z.number().int().nonnegative().optional(),
	incompleteSkillReview: z.boolean().optional(),
	modelNote: z.string().optional(),
	skipNote: z.string().optional(),
	scoreChange: z.number().nullable(),
	openCount: findingCount,
	inspectedLineCount: findingCount,
	gradedAt: z.string(),
})
export type InspectionReportCard = z.infer<typeof inspectionReportCard>

// the report card read: the latest report card, null if no Inspection of the Topic stored one, and whether the reader
// may export its issues with Fix all
export const inspectionReportCardResponse = z.object({
	reportCard: inspectionReportCard.nullable(),
	canFixAll: z.boolean(),
	coverage: z
		.object({
			id: z.string(),
			offset: z.number(),
			total: z.number(),
			lines: z.array(z.object({ reason: z.string(), item: z.string().optional() })),
		})
		.optional(),
	isPackageCoverageIncomplete: z.boolean().optional(),
	packageCoverageGaps: z.array(packageCoverageGap).optional(),
})
// The first mobile release expects a numeric score on every graded card.
export const legacyInspectionReportCardResponse = inspectionReportCardResponse.extend({
	reportCard: inspectionReportCard.extend({ score: inspectionScore }).nullable(),
})
export type InspectionReportCardResponse = z.infer<typeof inspectionReportCardResponse>
export type InspectionCoveragePage = NonNullable<InspectionReportCardResponse["coverage"]>
export const INSPECTION_COVERAGE_PAGE_SIZE = 25

/**
 * Returns how many percentage points a score rose or fell against the score before, to two decimals, null if there is
 * none.
 */
export function toInspectionScoreChange(score: number, previousScore: number | null): number | null {
	return previousScore === null ? null : Math.round((score - previousScore) * 100) / 100
}

/**
 * Returns how many open findings a row's severity counts hold.
 */
export function toOpenCount(severityCounts: InspectionSeverityCounts): number {
	return severityCounts.critical + severityCounts.high + severityCounts.medium + severityCounts.low
}

/**
 * Shows whole scores as "100%" and fractional scores with two decimals, as "99.80%".
 */
export function toInspectionScoreText(score: number): string {
	return `${Number.isInteger(score) ? score : score.toFixed(2)}%`
}

/**
 * Checks that two graded reports used one score formula and cover the same finished and unfinished subjects.
 */
export function haveComparableInspectionScores(
	currentReportCard: StoredInspectionReportCard,
	previousReportCard: StoredInspectionReportCard,
): boolean {
	const comparisonKey = (reportCard: StoredInspectionReportCard): string =>
		JSON.stringify([
			reportCard.scoreFormulaVersion ?? 1,
			!!reportCard.isPartial,
			reportCard.subjects.map((subjectGrade) => subjectGrade.subject).sort(),
			(reportCard.ungradedSubjects ?? [])
				.map((ungradedSubject) => [ungradedSubject.subject, ungradedSubject.reason])
				.sort(),
		])
	return currentReportCard.subjects.length > 0 && comparisonKey(currentReportCard) === comparisonKey(previousReportCard)
}

/**
 * Groups unfinished subjects by display name and attaches their settled file counts.
 */
export function toInspectionCoverageGroups(
	gaps: readonly InspectionGap[],
	usage?: InspectionFindingUsage | null,
): InspectionGap[] {
	const unfinishedSubjects = new Set(gaps.filter((gap) => gap.reason === "subject").flatMap((gap) => gap.items ?? []))
	for (const [subject, subjectUsage] of Object.entries(usage?.bySubject ?? {})) {
		if (subjectUsage.coverage === "unread" || subjectUsage.coverage === "incomplete") {
			unfinishedSubjects.add(subject)
		}
	}
	// Keep other groups intact for authorized file-level pagination.
	const coverageGroups = gaps.filter((gap) => gap.reason !== "subject")
	if (!unfinishedSubjects.size && coverageGroups.length === gaps.length) {
		return coverageGroups
	}
	// Resolve known area names before attaching counts.
	const coverageItems = usage?.unresolvedLeads ? [toUnresolvedLeadsText(usage.unresolvedLeads)] : []
	for (const subject of unfinishedSubjects) {
		if (!Object.hasOwn(INSPECTION_SUBJECT_NAMES, subject)) {
			continue
		}
		// Format only the stored counters.
		const subjectName = INSPECTION_SUBJECT_NAMES[subject as InspectionSubject]
		const subjectUsage = usage?.bySubject?.[subject]
		coverageItems.push(
			subjectUsage
				? `${subjectName}: ${subjectUsage.filesRead.toLocaleString("en-US")} of ${subjectUsage.scopeFiles.toLocaleString("en-US")} files`
				: subjectName,
		)
	}
	return [{ reason: "subject", items: coverageItems }, ...coverageGroups]
}

/**
 * Shows how many leads got no verdict, as "3 leads due for another check".
 */
function toUnresolvedLeadsText(unresolvedLeadCount: number): string {
	return `${unresolvedLeadCount} ${unresolvedLeadCount === 1 ? "lead" : "leads"} due for another check`
}

// Label coverage consistently across the report, email and log.
export function toLabeledCoverageGroups(gaps: readonly InspectionGap[], usage?: InspectionFindingUsage | null) {
	const groups = toInspectionCoverageGroups(gaps, usage)
	const labels: { label: string; items?: string[]; reason?: InspectionGap["reason"] }[] = groups.map(
		({ reason, items }) => ({
			reason,
			label: inspectionGapLabels[reason] ?? "Read incomplete",
			items,
		}),
	)
	// Show pending leads on their own when every area finished.
	if (usage?.unresolvedLeads && !groups.some(({ reason }) => reason === "subject")) {
		labels.unshift({ label: toUnresolvedLeadsText(usage.unresolvedLeads) })
	}
	return labels
}

/**
 * Returns public gap reasons from the stored status metrics.
 */
export function inspectionSummaryGaps(metrics?: Record<string, number> | null): InspectionGap[] {
	return (Object.keys(inspectionGapLabels) as InspectionGap["reason"][])
		.filter((reason) => metrics?.[`partial_${reason}`])
		.map((reason) => ({ reason }))
}

/**
 * Summarizes deliberate exclusions separately from missing coverage.
 */
export function inspectionSkipNote(metrics?: Record<string, number> | null): string | undefined {
	const skipReasons: Record<string, string> = {
		specs: "specifications",
		evals: "evaluations",
		docs: "documentation",
		examples: "examples",
		editor: "editor settings",
		generated: "generated or vendored code",
		data: "data and media",
		attributes: "Git attribute exclusions",
		tests: "tests",
	}
	const skipCounts = Object.entries(skipReasons)
		.map(([skipReason, group]) => ({ group, count: metrics?.[`skipped_${skipReason}`] ?? 0 }))
		.filter((skipCount) => skipCount.count > 0)
	// Count the files omitted by the selection rules.
	const skippedFileCount = skipCounts.reduce((totalCount, skipCount) => totalCount + skipCount.count, 0)
	return skippedFileCount
		? `Skipped ${skippedFileCount.toLocaleString("en-US")} ${skippedFileCount === 1 ? "file" : "files"} (${skipCounts.map((skipCount) => `${skipCount.group} ${skipCount.count}`).join(", ")}).`
		: undefined
}

/**
 * Names the alternate models that served requests, omitting private deployment names.
 */
export function inspectionModelNote(metrics?: Record<string, number> | null): string | undefined {
	// explain the inspection-wide change without identifying the account
	if (metrics?.opusRetentionFallback) {
		return "Carl switched to Claude Opus 5.5 because the connected key’s data retention settings ruled out Opus 5.6."
	}
	const fallbackModelNames = Object.entries(metrics ?? {}).flatMap(([metricName, metricCount]) => {
		if (!(metricCount > 0)) {
			return []
		}
		// Preserve the labels of older receipts.
		if (metricName === "fallbackOpus") {
			return ["Claude Opus"]
		}
		if (metricName === "fallbackFable") {
			return ["Claude Fable"]
		}
		// Allow only the model identifiers accepted on receipts.
		const fallbackModelId = metricName.slice("fallbackModel_".length)
		return metricName.startsWith("fallbackModel_") && isPublicInspectionModelId(fallbackModelId)
			? [fallbackModelId]
			: []
	})
	return fallbackModelNames.length ? `Carl also used ${fallbackModelNames.join(", ")}.` : undefined
}

/**
 * Formats public coverage details for email and the Inspection log.
 */
export function toInspectionCoverageSummary(
	gaps: readonly InspectionGap[],
	usage?: InspectionFindingUsage | null,
	metrics?: Record<string, number> | null,
): string[] {
	const modelNote = inspectionModelNote(metrics)
	const skipNote = inspectionSkipNote(metrics)
	return [...(modelNote ? [modelNote] : []), ...(skipNote ? [skipNote] : [])].concat(
		toLabeledCoverageGroups(gaps, usage).flatMap((gap) => [
			gap.label,
			...(gap.reason === "subject" ? (gap.items ?? []) : []),
		]),
	)
}
