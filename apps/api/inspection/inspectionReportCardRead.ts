// Keep the latest report’s gaps separate from the last complete scores used for the trend.
// The route and read_inspection_report_card check Topic access before this read.

import {
	INSPECTION_COVERAGE_PAGE_SIZE,
	type InspectionCoveragePage,
	type InspectionReportCard,
	toInspectionScoreChange,
	toOpenCount,
} from "@carlnotes/contracts/inspectionReportCards"
import { type InspectionGap, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm"

// the report cards a score's change compares: the latest and the one before
const COMPARED_REPORT_CARD_COUNT = 2

/**
 * Reads an inspection Topic's latest report card with its score's change, or null if no Inspection stored one.
 */
export async function readInspectionReportCard(topicId: string): Promise<InspectionReportCard | null> {
	return (await readGradedInspection(topicId))?.reportCard ?? null
}

/** Keep the report's inspection ID available to reads that also need its package evidence. */
export async function readGradedInspection(
	topicId: string,
): Promise<{ inspectionId: string; reportCard: InspectionReportCard } | null> {
	// the Topic's latest two Inspections that stored a report card
	const gradedInspections = await db
		.select({
			reportCard: inspections.reportCard,
			inspectedLineCount: inspections.inspectedLineCount,
			findingsWrittenAt: inspections.findingsWrittenAt,
			inspectionId: inspections.id,
		})
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				isNotNull(inspections.reportCard),
				eq(inspections.status, "succeeded"),
				isNull(inspections.reportGaps),
				sql`${inspections.isPassStoppedAtBudget} is not true and not coalesce('incomplete'=any(${inspections.readReasons}),false)`,
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(COMPARED_REPORT_CARD_COUNT)

	// the latest report card, and its score's change against the one before
	const [latest, previous] = gradedInspections
	const reportCard = latest?.reportCard
	if (!reportCard) {
		return null
	}
	return {
		inspectionId: latest.inspectionId,
		reportCard: {
			...reportCard,
			scoreChange: toInspectionScoreChange(reportCard.score, previous?.reportCard?.score ?? null),
			openCount: toOpenCount(reportCard.severityCounts),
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
		})
		.from(inspections)
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "succeeded")))
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
		.limit(1)
	if (!latestInspection) {
		return null
	}
	// recognize incomplete reports from earlier releases.
	const gaps = latestInspection.gaps ?? []
	if (!gaps.length && latestInspection.isPassStoppedAtBudget) {
		gaps.push({ reason: "budget" })
	}
	if (!gaps.length && latestInspection.reasons?.includes("incomplete")) {
		gaps.push({ reason: "subject" })
	}
	// keep a complete report free of empty coverage fields.
	if (!gaps.length) {
		return { inspectionId: latestInspection.inspectionId }
	}

	// send a bounded slice even when the tree contains many omitted files.
	return {
		inspectionId: latestInspection.inspectionId,
		coverage: toInspectionCoveragePage(latestInspection.inspectionId, gaps, offset),
	}
}

function toInspectionCoveragePage(inspectionId: string, gaps: InspectionGap[], offset: number): InspectionCoveragePage {
	const lines: InspectionCoveragePage["lines"] = []
	let total = 0
	for (const gap of gaps) {
		// skip whole groups outside this page and count a reason without paths once.
		const gapStartOffset = total
		total += gap.items?.length || 1
		if (total <= offset || lines.length >= INSPECTION_COVERAGE_PAGE_SIZE) {
			continue
		}
		// visit only the items this page will show.
		const reason = inspectionGapLabels[gap.reason] ?? "Read incomplete"
		const end = Math.min(total, offset + INSPECTION_COVERAGE_PAGE_SIZE)
		for (let index = Math.max(gapStartOffset, offset); index < end; index++) {
			lines.push({ reason, item: gap.items?.[index - gapStartOffset] })
		}
	}
	return { id: inspectionId, lines, offset, total }
}
