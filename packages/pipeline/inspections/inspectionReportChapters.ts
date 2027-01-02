import { type DbHandle, db } from "@carlnotes/db"
import { inspectionFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { and, eq, inArray, sql } from "drizzle-orm"
import { readInspectionStep } from "./inspectionCost"
import type { PlanInspectionFinding } from "./planInspectionPodcastEpisode"

export const REPORT_CHAPTER_FINDINGS = "report-chapter-findings"

export type ReportChapterFinding = PlanInspectionFinding & {
	omittedFindingCount?: number
	lastSeenInspectionId: string | null
	title?: string | null
	mechanism?: string
	fix?: string
}

/** Returns the findings saved at publication, including their original wording when available. */
export function readReportChapters(inspectionId: string): Promise<ReportChapterFinding[] | undefined> {
	return readInspectionStep(inspectionId, REPORT_CHAPTER_FINDINGS)
}

const CHAPTER_BATCH_SIZE = 100

// Read large legacy receipts in pages while keeping a single version of the ranks.
async function loadChapterRanks(handle: DbHandle, chapters: ReportChapterFinding[]) {
	const ranks = new Map<string, Pick<ReportChapterFinding, "lastSeenInspectionId" | "severityRank" | "title">>()
	for (let offset = 0; offset < chapters.length; offset += CHAPTER_BATCH_SIZE) {
		const ids = chapters.slice(offset, offset + CHAPTER_BATCH_SIZE).map((chapter) => chapter.inspectionFindingId)
		// Load only the fields enrichment can update and the version they belong to.
		const rows = await handle
			.select({
				id: inspectionFindings.id,
				title: inspectionFindings.title,
				severityRank: inspectionFindings.severityRank,
				lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
			})
			.from(inspectionFindings)
			.where(inArray(inspectionFindings.id, ids))
		// Merge each batch before fetching another.
		for (const row of rows) {
			ranks.set(row.id, row)
		}
	}
	return ranks
}

/** Preserves enriched titles and ranks without changing the evidence or membership at publication. */
export async function refreshReportChapterTitlesAndRanks(inspectionId: string): Promise<void> {
	// Leave reports without saved chapter evidence untouched.
	const chapters = await readReportChapters(inspectionId)
	if (!chapters?.length) {
		return
	}
	// Read only the findings in this episode's original report.
	const inspectionFindingsById =
		chapters.length <= CHAPTER_BATCH_SIZE
			? await loadChapterRanks(db, chapters)
			: await db.transaction((transaction) => loadChapterRanks(transaction, chapters), {
					isolationLevel: "repeatable read",
					accessMode: "read only",
				})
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
