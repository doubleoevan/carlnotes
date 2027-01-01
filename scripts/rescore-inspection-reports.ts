// gives the last report of each inspection Topic the score of the current formula. only the scores change, and only if
// the Topic's findings still have the counts of the report. it prints the old and the new score of each report. run it
// under doppler with bun run inspection-reports:rescore. --apply saves the new scores
import {
	INSPECTION_SCORE_FORMULA_VERSION,
	type StoredInspectionReportCard,
} from "@carlnotes/contracts/inspectionReportCards"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { publishedReportFilter } from "@carlnotes/db/inspectionReports"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import {
	toInspectionReportCard,
	toWrittenInspectionFindings,
} from "@carlnotes/pipeline/inspections/inspectionReportCard"
import { desc, eq, isNotNull, sql } from "drizzle-orm"

// what a score is computed from
const reportColumns = {
	id: inspections.id,
	inspectionKind: inspections.inspectionKind,
	inspectedLineCount: inspections.inspectedLineCount,
	inspectionPackageChanges: inspections.inspectionPackageChanges,
	reportCard: inspections.reportCard,
}
const findingColumns = {
	id: inspectionFindings.id,
	fingerprint: inspectionFindings.fingerprint,
	findingType: inspectionFindings.findingType,
	subject: inspectionFindings.subject,
	severity: inspectionFindings.severity,
	isOnHotPath: inspectionFindings.isOnHotPath,
	status: inspectionFindings.status,
	isNotInspected: inspectionFindings.isNotInspected,
}
type PublishedReport = Pick<typeof inspections.$inferSelect, keyof typeof reportColumns>
type StoredFinding = Pick<typeof inspectionFindings.$inferSelect, keyof typeof findingColumns>

// a report that an earlier formula scored. it has no new score if a finding has changed since
type RescoredReport = { inspectionId: string; inspectionKind: string; oldScore: number; newScore: number | null }

const shouldSaveScores = Bun.argv.includes("--apply")

// score each Topic's last report
const inspectionTopics = await db.select({ id: topics.id }).from(topics).where(isNotNull(topics.inspectionKind))
for (const { id: topicId } of inspectionTopics) {
	const rescoredReport = await rescoreLastReport(topicId)
	if (!rescoredReport) {
		continue
	}
	console.log(JSON.stringify({ topicId, ...rescoredReport }))

	// drop the stored copies of the pages that show the old score
	if (shouldSaveScores && rescoredReport.newScore !== null) {
		await clearStatusReads("inspection", topicId)
		await clearVisitorPagesOfTopic(topicId)
	}
}
process.exit(0)

// score a Topic's last report again, or return null if it has no score or already has the current one
async function rescoreLastReport(topicId: string): Promise<RescoredReport | null> {
	return db.transaction(async (transaction) => {
		// take the lock of a publication
		await transaction.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).for("no key update")
		const [lastReport] = await transaction
			.select(reportColumns)
			.from(inspections)
			.where(publishedReportFilter(topicId))
			.orderBy(desc(inspections.startedAt))
			.limit(1)
		// leave out a report without a score and one with the current formula
		const oldScore = lastReport?.reportCard?.score ?? null
		if (
			!lastReport ||
			oldScore === null ||
			lastReport.reportCard?.scoreFormulaVersion === INSPECTION_SCORE_FORMULA_VERSION
		) {
			return null
		}

		// grade the findings as they are now
		const storedFindings = await transaction
			.select(findingColumns)
			.from(inspectionFindings)
			.where(eq(inspectionFindings.topicId, topicId))
		const newReportCard = toRescoredReportCard(lastReport, storedFindings)

		// save the scores, and keep the time of the last real change
		if (shouldSaveScores && newReportCard) {
			await transaction
				.update(inspections)
				.set({ reportCard: newReportCard, updatedAt: sql`${inspections.updatedAt}` })
				.where(eq(inspections.id, lastReport.id))
		}

		// return both scores
		const { id: inspectionId, inspectionKind } = lastReport
		return { inspectionId, inspectionKind, oldScore, newScore: newReportCard?.score ?? null }
	})
}

// the report card with the scores of the current formula, or null if the findings do not have its counts any more
function toRescoredReportCard(
	{ inspectionKind, inspectedLineCount, inspectionPackageChanges, reportCard }: PublishedReport,
	storedFindings: StoredFinding[],
): StoredInspectionReportCard | null {
	if (!reportCard || !inspectedLineCount) {
		return null
	}

	// find the areas that the report did not grade
	const { subjects: allSubjects } = INSPECTION_KINDS[inspectionKind]
	const isGraded = (subject: string): boolean => reportCard.subjects.some((row) => row.subject === subject)
	const unfinishedSubjects = (reportCard.ungradedSubjects ?? [])
		.filter(({ reason }) => reason === "incomplete")
		.map(({ subject }) => subject)
	const emptySubjects = allSubjects.filter((subject) => !isGraded(subject) && !unfinishedSubjects.includes(subject))

	// grade the other areas, and compare their counts with the report
	const newReportCard = toInspectionReportCard({
		inspectionKind,
		isPartial: reportCard.isPartial,
		unfinishedSubjects,
		emptySubjects,
		subjectsWithInspectionFindingCandidates: new Set(allSubjects),
		findings: toWrittenInspectionFindings({
			storedFindings,
			changes: { inserts: [], updates: [], mergedFindings: reportCard.mergedFindings },
			packageChanges: inspectionPackageChanges?.rows,
		}),
		inspectedLineCount,
		fixedCount: reportCard.fixedCount,
	})
	if (!Bun.deepEquals(toCounts(reportCard), toCounts(newReportCard))) {
		return null
	}
	const { score, scoreFormulaVersion, subjects } = newReportCard
	return { ...reportCard, score, scoreFormulaVersion, subjects }
}

// the open findings by severity, overall and in each graded area
function toCounts({ severityCounts, subjects }: StoredInspectionReportCard): unknown[] {
	return [severityCounts, ...subjects.map((subjectGrade) => [subjectGrade.subject, subjectGrade.severityCounts])]
}
