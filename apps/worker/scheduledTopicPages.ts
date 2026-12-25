// the scheduled Topics' ids a limited number at a time in sweep order, the Topic whose last completed Scan is oldest
// first, and the Topics of some of those ids

import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, gt, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm"
import { toLastCompletedScans, toScheduledTopicFilter } from "./scheduledTopicFilter"
import type { Topic } from "./scheduledTopicScans"

// how many ids one read returns. each read orders every scheduled Topic, so one read serves many pages of Topics
const SCHEDULED_TOPIC_IDS_PER_READ = 1000

// the cursor after one read's last Topic: when its last completed Scan started, null if it has none, and its id
export type ScheduledTopicCursor = { lastCompletedScanStartedAt: string | null; topicId: string }

// one read's Topic ids, how many Topics are scheduled from this read on, and the cursor after its last Topic
export type ScheduledTopicIdPage = {
	topicIds: string[]
	scheduledTopicCount: number
	nextCursor: ScheduledTopicCursor | undefined
}

/**
 * Returns the ids of the Topics scheduled for a Scan now, up to 1,000 of them after a cursor. A Topic that never
 * completed a Scan comes first, then the Topic whose last completed Scan is oldest, with a Topic's id to order a tie,
 * so a sweep that cannot start every Topic leaves the ones that scanned most recently. The count covers only the
 * scheduled Topics after the cursor.
 */
export async function loadScheduledTopicIdPage(
	now: Date,
	cursor?: ScheduledTopicCursor,
): Promise<ScheduledTopicIdPage> {
	// the scheduled Topics over each Topic's last completed Scan, oldest last completed Scan first
	const lastCompletedScans = toLastCompletedScans()
	const topicRows = await db
		.select({
			topicId: topics.id,
			lastCompletedScanStartedAt: sql<string | null>`${lastCompletedScans.startedAt}::text`,
			scheduledTopicCount: sql<string>`count(*) over ()`,
		})
		.from(topics)
		.leftJoinLateral(lastCompletedScans, sql`true`)
		.where(
			and(
				toScheduledTopicFilter(now, lastCompletedScans.startedAt),
				cursor && toAfterCursorFilter(lastCompletedScans.startedAt, cursor),
			),
		)
		.orderBy(sql`${lastCompletedScans.startedAt} asc nulls first`, asc(topics.id))
		.limit(SCHEDULED_TOPIC_IDS_PER_READ)
	return {
		topicIds: topicRows.map((topicRow) => topicRow.topicId),
		scheduledTopicCount: Number(topicRows[0]?.scheduledTopicCount ?? 0),
		nextCursor: topicRows.at(-1),
	}
}

// the Topics after a cursor. Topics with no completed Scan sort first, so a cursor on one is followed by the rest of
// them and then every Topic with a completed Scan
function toAfterCursorFilter(
	startedAt: SQL.Aliased<Date | null>,
	{ lastCompletedScanStartedAt, topicId }: ScheduledTopicCursor,
): SQL | undefined {
	if (lastCompletedScanStartedAt === null) {
		return or(isNotNull(startedAt), gt(topics.id, topicId))
	}
	return sql`(${startedAt}, ${topics.id}) > (${lastCompletedScanStartedAt}::timestamptz, ${topicId})`
}

/**
 * Returns the Topics of some scheduled Topic ids, in the order of the ids. A Topic deleted since its id was
 * read is left out.
 */
export async function loadScheduledTopics(topicIds: string[]): Promise<Topic[]> {
	// no ids read nothing
	if (topicIds.length === 0) {
		return []
	}

	// read the Topics, then put them back in the order of the ids
	const topicRows = await db.select().from(topics).where(inArray(topics.id, topicIds))
	const topicById = new Map(topicRows.map((topic) => [topic.id, topic]))
	return topicIds.flatMap((topicId) => topicById.get(topicId) ?? [])
}
