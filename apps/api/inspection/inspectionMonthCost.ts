// a Topic's Inspection cost since a time, which the Topic's cost this month adds to its Scans'
import { inspections } from "@carlnotes/db/schema/inspections"
import { type AnyColumn, and, eq, gte, type SQL, sql } from "drizzle-orm"

/**
 * Returns the sum of a Topic's Inspection cost started since a time, as one SQL expression on the Topic's id or its id
 * column. A Topic that runs Scans sums to 0.
 */
export function toInspectionCostSince(topicId: string | AnyColumn, since: Date): SQL<string> {
	return sql<string>`(select coalesce(sum(${inspections.cost}), 0) from ${inspections}
		where ${and(eq(inspections.topicId, topicId), eq(inspections.usesFreePublicInspectionAllowance, false), gte(inspections.startedAt, since))})`
}
