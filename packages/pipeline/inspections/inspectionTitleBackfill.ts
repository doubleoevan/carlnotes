// Limit a legacy backfill to public Findings the platform can pay to title.
import { db } from "@carlnotes/db"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { and, asc, inArray, isNull, lte, sql } from "drizzle-orm"
import { TITLE_BATCH_SIZE, type UntitledInspectionFinding } from "./writeInspectionFindingTitles"

// Legacy backfills have no owner credential. Check both the original charge and current plan before reading text.
export const PLATFORM_PAID_PUBLIC_INSPECTION_FINDING = sql`exists (select 1 from ${inspectionRepositories}
	join ${inspections} on ${inspections.id}=${inspectionFindings.firstInspectionId}
	join ${billingSubscriptions} on ${billingSubscriptions.userId}=${inspectionRepositories.ownerId}
	where ${inspectionRepositories.topicId}=${inspectionFindings.topicId}
	and ${inspections.topicId}=${inspectionRepositories.topicId}
	and ${inspectionRepositories.repositoryVisibility}='public' and ${inspections.repositoryVisibility}='public'
	and ${inspectionRepositories.githubGrantId} is null and ${inspectionRepositories.pauseReason} is null
	and ${billingSubscriptions.inspectionPayer}='platform' and ${inspections.inspectionPayer}='platform')`

type UntitledInspectionFindingRow = UntitledInspectionFinding & { createdAt: string; total: number }

// Rank only eligible rows. Keep PostgreSQL's sub-millisecond ordering in the continuation.
export async function loadTitleBackfillPage(topicIds: string[], after?: UntitledInspectionFindingRow) {
	const { id, topicId, createdAt, title, findingType, subject, filePath, mechanism } = inspectionFindings
	const later = after ? sql`(${createdAt},${id}) > (${after.createdAt}::timestamptz,${after.id})` : undefined
	const ranked = db
		.select({
			id,
			topicId,
			findingType,
			subject,
			filePath,
			mechanism,
			// Preserve the original summary if the model stops returning usable titles.
			total: sql<number>`(count(*) over(partition by ${topicId}))::int`.as("total"),
			createdAt: sql<string>`${createdAt}::text`.as("created_at_text"),
			position: sql<number>`row_number() over(partition by ${topicId} order by ${createdAt},${id})`.as("position"),
		})
		.from(inspectionFindings)
		.where(and(inArray(topicId, topicIds), isNull(title), PLATFORM_PAID_PUBLIC_INSPECTION_FINDING, later))
		.as("ranked_findings")
	// Return one call's worth of text per Topic.
	const rows = await db
		.select()
		.from(ranked)
		.where(lte(ranked.position, TITLE_BATCH_SIZE))
		.orderBy(asc(ranked.topicId), asc(ranked.position))
	// Keep each Topic’s oldest Findings first.
	const groups = new Map<string, UntitledInspectionFindingRow[]>()
	for (const row of rows) {
		const group = groups.get(row.topicId) ?? []
		group.push(row)
		groups.set(row.topicId, group)
	}
	return groups
}
