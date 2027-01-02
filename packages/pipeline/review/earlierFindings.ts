import { db } from "@carlnotes/db"
import { findingReviewCursors, findings, resources } from "@carlnotes/db/schema/scans"
import { and, eq, gt, lte, sql } from "drizzle-orm"
import type { Resource } from "./filter"
import { reviewResourceFields } from "./filteredFindings"
import { isCarlNotesGeneratedContentUrl, isOwnTopicPageUrl } from "./ownTopicPages"

const EARLIER_FINDING_LIMIT = 100

/** Rotate through stale Findings. Advance even on a failed score without changing any review hash. */
export async function loadEarlierFindings(
	topicId: string,
	topicContextHash: string,
	priorityUrls: ReadonlySet<string>,
): Promise<Resource[]> {
	const [cursor] = await db
		.select({ resourceId: findingReviewCursors.resourceId })
		.from(findingReviewCursors)
		.where(eq(findingReviewCursors.topicId, topicId))
	const selected: Resource[] = []
	// Wrap only once and never read an earlier Finding twice in a Scan.
	const ranges: { after?: string; through?: string }[] = cursor
		? [
				{ after: cursor.resourceId, through: undefined },
				{ after: undefined, through: cursor.resourceId },
			]
		: [{}]
	for (const range of ranges) {
		let after: string | undefined = range.after
		while (selected.length < EARLIER_FINDING_LIMIT) {
			// Seek in the unique Topic and Resource index.
			const rows: Resource[] = await db
				.select(reviewResourceFields)
				.from(findings)
				.innerJoin(resources, eq(resources.id, findings.resourceId))
				.where(
					and(
						eq(findings.topicId, topicId),
						after ? gt(findings.resourceId, after) : undefined,
						range.through ? lte(findings.resourceId, range.through) : undefined,
						sql`${findings.rating} is distinct from 'down'`,
						sql`(${findings.reviewedContextHash} is distinct from ${topicContextHash} or ${findings.reviewedContentHash} is distinct from ${resources.contentHash})`,
					),
				)
				.orderBy(findings.resourceId)
				.limit(EARLIER_FINDING_LIMIT)
			// Skip previously selected and first-party pages before counting the batch.
			const eligible = rows.filter(
				({ url }) => !priorityUrls.has(url) && !isOwnTopicPageUrl(url, topicId) && !isCarlNotesGeneratedContentUrl(url),
			)
			selected.push(...eligible.slice(0, EARLIER_FINDING_LIMIT - selected.length))
			// End the range when there are no more matches.
			if (rows.length < EARLIER_FINDING_LIMIT) {
				break
			}
			after = rows.at(-1)?.id
		}
	}
	// Keep the cursor separate from Topic edits and Finding timestamps.
	const last = selected.at(-1)
	if (last && selected.length === EARLIER_FINDING_LIMIT) {
		await db
			.insert(findingReviewCursors)
			.values({ topicId, resourceId: last.id })
			.onConflictDoUpdate({ target: findingReviewCursors.topicId, set: { resourceId: last.id } })
	}
	// Pass the selected rows on in cursor order.
	return selected
}
