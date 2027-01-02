// a Topic's cost this month: its Scans with their Podcast Episodes and films, and Inspections that its owner paid for

import { type AnyColumn, and, eq, gte, type SQL, sql } from "drizzle-orm"
import { inspections } from "./schema/inspections"
import { podcastEpisodes, topicVideos } from "./schema/podcast"
import { scans } from "./schema/scans"
import { topics } from "./schema/topics"

/**
 * Returns what a Topic cost since a time, as one SQL expression on the Topic's id or its id column.
 * It sums the Scans with their Podcast Episodes and films, and the Inspections that the Topic's owner paid for.
 */
export function toTopicCostSince(topicId: string | AnyColumn, since: Date): SQL<string> {
	// the Topic's owner, read from the Topic of each Inspection
	const topicOwnerId = sql`(select ${topics.ownerId} from ${topics} where ${topics.id} = ${inspections.topicId})`

	// the Scans, each with what it led to, and the Inspections
	const scanCost = sql`(select coalesce(sum(${toScanCostWithPodcastEpisode()}), 0) from ${scans}
		where ${and(eq(scans.topicId, topicId), gte(scans.startedAt, since))})`
	const inspectionCost = sql`(select coalesce(sum(${inspections.cost}), 0) from ${inspections}
		where ${and(eq(inspections.topicId, topicId), eq(inspections.billedUserId, topicOwnerId), eq(inspections.isPlatformSponsored, false), gte(inspections.startedAt, since))})`
	return sql<string>`(${scanCost} + ${inspectionCost})`
}

/**
 * Returns what the Scan of the row a query reads from `scans` cost, with the Podcast Episode it led to and that Podcast
 * Episode's film, as one SQL expression.
 */
export function toScanCostWithPodcastEpisode(): SQL<string> {
	// nested in an outer expression, because drizzle leaves the table off a column at a select field's top level in a
	// query that reads one table, which would turn "scans"."id" into the Podcast Episode's "id"
	const scanCostWithPodcastEpisode = sql`(${scans.cost} + coalesce((select sum(${podcastEpisodes.cost} + coalesce(${topicVideos.cost}, 0))
		from ${podcastEpisodes} left join ${topicVideos} on ${topicVideos.podcastEpisodeId} = ${podcastEpisodes.id}
		where ${podcastEpisodes.scanId} = ${scans.id}), 0))`
	return sql<string>`${scanCostWithPodcastEpisode}`
}
