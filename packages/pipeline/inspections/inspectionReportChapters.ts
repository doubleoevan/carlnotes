import { db } from "@carlnotes/db"
import { inspectionFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { and, eq, inArray, sql } from "drizzle-orm"
import { readInspectionStep } from "./inspectionCost"
import type { PlanInspectionFinding } from "./planInspectionPodcastEpisode"

export const REPORT_CHAPTER_FINDINGS = "report-chapter-findings"

export type ReportChapterFinding = PlanInspectionFinding & {
	lastSeenInspectionId: string | null
	title?: string | null
	mechanism?: string
	fix?: string
}

/** Returns the findings saved at publication, including their original wording when available. */
export function readReportChapters(inspectionId: string): Promise<ReportChapterFinding[] | undefined> {
	return readInspectionStep(inspectionId, REPORT_CHAPTER_FINDINGS)
}

/** Preserves enriched titles and ranks without changing the evidence or membership at publication. */
export async function refreshReportChapterTitlesAndRanks(inspectionId: string): Promise<void> {
	// Leave reports without saved chapter evidence untouched.
	const chapters = await readReportChapters(inspectionId)
	if (!chapters?.length) {
		return
	}
	// Read only the findings in this episode's original report.
	const inspectionFindingRows = await db
		.select({
			id: inspectionFindings.id,
			title: inspectionFindings.title,
			severityRank: inspectionFindings.severityRank,
			lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
		})
		.from(inspectionFindings)
		.where(
			inArray(
				inspectionFindings.id,
				chapters.map((chapter) => chapter.inspectionFindingId),
			),
		)
	const inspectionFindingsById = new Map(inspectionFindingRows.map((row) => [row.id, row]))
	// Ignore a changed row once a later Inspection has seen it.
	const payload = chapters.map((chapter) => {
		const finding = inspectionFindingsById.get(chapter.inspectionFindingId)
		if (!finding || finding.lastSeenInspectionId !== chapter.lastSeenInspectionId) {
			return chapter
		}
		return { ...chapter, title: finding.title, severityRank: finding.severityRank }
	})
	// Update only the existing receipt, even if cleanup raced the activity.
	await db
		.update(inspectionSteps)
		.set({ payload })
		.where(
			and(
				eq(inspectionSteps.inspectionId, inspectionId),
				eq(inspectionSteps.stepKey, REPORT_CHAPTER_FINDINGS),
				// A later ranking pass can reorder an open finding without changing its last-seen ID.
				sql`not exists (select from ${inspections} original join ${inspections} later
				on later.topic_id=original.topic_id and later.id<>original.id and later.started_at>=original.started_at
				where original.id=${inspectionId})`,
			),
		)
}
