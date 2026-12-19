import { toInspectionReadmeBadgeLabel } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { toInspectionRepositoryGrantFilter } from "@carlnotes/db/topicViewAccess"
import { toInspectionReadmeBadgeSvg } from "@carlnotes/nightshift/inspectionReadmeBadge"
import { and, eq, exists, isNotNull, or } from "drizzle-orm"
import { readInspectionReportCard } from "./inspectionReportCardRead"

/**
 * Shows the inspection type and score for every Topic visibility while the repository grant is valid.
 */
export async function readInspectionReadmeBadge(
	topicId: string,
): Promise<{ svg: string; kind: string; isGraded: boolean } | null> {
	// Include interim reports in the badge.
	const publishedInspectionQuery = db
		.select({ id: inspections.id })
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topics.id),
				or(
					eq(inspections.status, "succeeded"),
					and(eq(inspections.status, "running"), isNotNull(inspections.reportCard)),
				),
			),
		)
	const [topic] = await db
		.select({
			inspectionKind: topics.inspectionKind,
			hasPublishedInspection: exists(publishedInspectionQuery),
		})
		.from(topics)
		.where(and(eq(topics.id, topicId), toInspectionRepositoryGrantFilter()))
	const readmeBadgeLabel = toInspectionReadmeBadgeLabel(topic?.inspectionKind)
	if (!topic?.inspectionKind || !readmeBadgeLabel) {
		return null
	}

	// Read the latest published card even if no area has a grade.
	const inspectionReportCard = topic.hasPublishedInspection ? await readInspectionReportCard(topicId) : null
	const inspectionScore = inspectionReportCard?.score ?? null
	return {
		svg: toInspectionReadmeBadgeSvg(
			readmeBadgeLabel,
			inspectionScore,
			toInspectionScoreText,
			inspectionReportCard?.isPartial ? inspectionReportCard.openCount : undefined,
		),
		kind: topic.inspectionKind,
		isGraded: inspectionScore !== null,
	}
}
