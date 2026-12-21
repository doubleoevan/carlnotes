// when a Source last read without failing

import { and, desc, eq, sql } from "drizzle-orm"
import { db } from "./index"
import { scans } from "./schema/scans"

/**
 * The start of the newest succeeded Scan of the Source's Topic in which the Source read without failing, or null if
 * no such Scan exists.
 */
export async function loadSourceLastReadAt({
	topicId,
	sourceId,
}: {
	topicId: string
	sourceId: string
}): Promise<Date | null> {
	// ingest_source_results lists one entry per Source under sources, and "ok" is a read that did not fail or fall back
	const okSourceResult = JSON.stringify({ sources: [{ sourceId, status: "ok" }] })
	const [lastScan] = await db
		.select({ startedAt: scans.startedAt })
		.from(scans)
		.where(
			and(
				eq(scans.topicId, topicId),
				eq(scans.status, "succeeded"),
				sql`${scans.ingestSourceResults} @> ${okSourceResult}::jsonb`,
			),
		)
		.orderBy(desc(scans.startedAt))
		.limit(1)
	return lastScan?.startedAt ?? null
}
