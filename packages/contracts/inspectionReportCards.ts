// an inspection's report card: the scores an Inspection stores of what it verified, overall and for each subject, the
// trend against the Inspection before, and the shapes of its reads. code computes every number, and no model does

import { z } from "zod"
import { packageCoverageGap } from "./inspectionPackageChanges"
import { inspectionSubjectDisplay } from "./inspections"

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

// a report card as an Inspection stores it: the overall score and counts, the findings its comparison confirmed fixed,
// the findings dismissed, and each subject's row
export const storedInspectionReportCard = z.object({
	score: inspectionScore,
	severityCounts: inspectionSeverityCounts,
	fixedCount: findingCount,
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
})
export type StoredInspectionReportCard = z.infer<typeof storedInspectionReportCard>

// one subject's row of the report card, as stored and as the read returns it
export type InspectionReportCardSubject = z.infer<typeof storedSubjectGrade>

// the latest report card as the read returns it, with its score's change since the one before in percentage points,
// null if there is none, the open count, the lines it graded, and when its Inspection wrote it
const inspectionReportCard = storedInspectionReportCard.extend({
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
