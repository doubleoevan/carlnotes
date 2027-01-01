// the report that an inspection Topic shows, and the findings that it leaves out
import { and, eq, isNotNull, or, type SQL, sql } from "drizzle-orm"
import { inspectionFindings, inspections } from "./schema/inspections"

/**
 * Returns the filter of a Topic's Inspections that published a report, an interim one of a running Inspection included.
 */
export function publishedReportFilter(topicId: string): SQL | undefined {
	return and(
		eq(inspections.topicId, topicId),
		isNotNull(inspections.reportCard),
		or(eq(inspections.status, "succeeded"), eq(inspections.status, "running")),
	)
}

/**
 * Returns the filter that leaves out each finding that the Topic's latest report merged into another finding.
 */
export function toUnmergedFindingFilter(topicId: string): SQL {
	return sql`(select ${inspections.reportCard}->'mergedFindings' from ${inspections} where ${publishedReportFilter(topicId)}
		order by ${inspections.startedAt} desc limit 1)->>${inspectionFindings.id} is null`
}
