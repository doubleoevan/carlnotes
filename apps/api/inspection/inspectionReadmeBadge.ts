import { toInspectionReadmeBadgeLabel } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { toReadableTopicFilter } from "@carlnotes/db/topicViewAccess"
import { toInspectionReadmeBadgeSvg } from "@carlnotes/nightshift/inspectionReadmeBadge"
import { and, eq, exists } from "drizzle-orm"
import { readInspectionReportCard } from "./inspectionReportCardRead"

/**
 * Reads the inspection badge with visitor access.
 */
export async function readInspectionReadmeBadge(topicId: string): Promise<string | null> {
	// check for a completed inspection independently of a provisional score
	const successfulInspectionQuery = db
		.select({ id: inspections.id })
		.from(inspections)
		.where(and(eq(inspections.topicId, topics.id), eq(inspections.status, "succeeded")))
	const [topic] = await db
		.select({
			visibility: topics.visibility,
			inspectionKind: topics.inspectionKind,
			hasSuccessfulInspection: exists(successfulInspectionQuery),
		})
		.from(topics)
		.where(and(eq(topics.id, topicId), toReadableTopicFilter(null)))
	const readmeBadgeLabel = topic && toInspectionReadmeBadgeLabel(topic)
	if (!topic || !readmeBadgeLabel) {
		return null
	}

	// read the latest grade after the first successful inspection
	const inspectionReportCard = topic.hasSuccessfulInspection ? await readInspectionReportCard(topicId) : null
	return toInspectionReadmeBadgeSvg(readmeBadgeLabel, inspectionReportCard?.score ?? null, toInspectionScoreText)
}
