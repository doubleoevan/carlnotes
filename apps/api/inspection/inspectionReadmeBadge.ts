import { toInspectionReadmeBadgeLabel } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { toInspectionRepositoryGrantFilter } from "@carlnotes/db/topicViewAccess"
import { toInspectionReadmeBadgeSvg } from "@carlnotes/nightshift/inspectionReadmeBadge"
import { and, eq, exists } from "drizzle-orm"
import { readInspectionReportCard } from "./inspectionReportCardRead"

/**
 * Shows the inspection type and score for every Topic visibility while the repository grant is valid.
 */
export async function readInspectionReadmeBadge(
	topicId: string,
): Promise<{ svg: string; kind: string; isGraded: boolean } | null> {
	// check for a completed inspection independently of a provisional score
	const successfulInspectionQuery = db
		.select({ id: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.topicId, topics.id), eq(inspections.status, "succeeded")))
	const [topic] = await db
		.select({
			inspectionKind: topics.inspectionKind,
			hasSuccessfulInspection: exists(successfulInspectionQuery),
		})
		.from(topics)
		.where(and(eq(topics.id, topicId), toInspectionRepositoryGrantFilter()))
	const readmeBadgeLabel = toInspectionReadmeBadgeLabel(topic?.inspectionKind)
	if (!topic?.inspectionKind || !readmeBadgeLabel) {
		return null
	}

	// read the latest grade after the first successful inspection
	const inspectionReportCard = topic.hasSuccessfulInspection ? await readInspectionReportCard(topicId) : null
	const inspectionScore = inspectionReportCard?.score ?? null
	return {
		svg: toInspectionReadmeBadgeSvg(readmeBadgeLabel, inspectionScore, toInspectionScoreText),
		kind: topic.inspectionKind,
		isGraded: inspectionScore !== null,
	}
}
