// an inspection Topic's report card read, for the route and read_inspection_report_card: the latest stored report card,
// and its score's change against the report card before. its caller checks the Topic's access first

import {
	type InspectionReportCard,
	toInspectionScoreChange,
	toOpenCount,
} from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq, isNotNull } from "drizzle-orm"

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
		.where(and(eq(inspections.topicId, topicId), isNotNull(inspections.reportCard)))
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
