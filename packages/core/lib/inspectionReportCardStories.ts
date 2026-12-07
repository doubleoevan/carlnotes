// the invented report card the web and mobile report card stories show: the one a member reads with Fix all, and the
// one a visitor reads without it
import type { InspectionReportCard, InspectionReportCardSubject } from "@carlnotes/contracts/inspectionReportCards"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"

/** The fictional inspection Topic the stories grade. */
export const INSPECTION_REPORT_CARD_STORY_TOPIC = { id: "story-topic", name: "Bean Market performance" }

// one subject's row: its score and its open findings by severity
function toStorySubject(
	subject: InspectionSubject,
	score: number,
	[critical, high, medium, low]: [number, number, number, number],
): InspectionReportCardSubject {
	return { subject, score, severityCounts: { critical, high, medium, low } }
}

// the report card: two subjects with open findings, three with none
const STORY_REPORT_CARD: InspectionReportCard = {
	score: 88.42,
	scoreChange: 10.3,
	severityCounts: { critical: 1, high: 2, medium: 3, low: 1 },
	openCount: 7,
	fixedCount: 4,
	dismissedCount: 2,
	inspectedLineCount: 48_210,
	gradedAt: "2026-12-05T12:00:00.000Z",
	subjects: [
		toStorySubject("databaseQueries", 71.36, [1, 1, 2, 0]),
		toStorySubject("hotPathIo", 92.18, [0, 1, 1, 1]),
		toStorySubject("memoryAndAllocation", 100, [0, 0, 0, 0]),
		toStorySubject("frontendRenderingAndBundle", 100, [0, 0, 0, 0]),
		toStorySubject("concurrencyAndJobs", 100, [0, 0, 0, 0]),
	],
}

/** The report card as a member and as a visitor read it. */
export const INSPECTION_REPORT_CARD_STORY_READS = {
	member: { reportCard: STORY_REPORT_CARD, canFixAll: true },
	visitor: { reportCard: STORY_REPORT_CARD, canFixAll: false },
} as const
