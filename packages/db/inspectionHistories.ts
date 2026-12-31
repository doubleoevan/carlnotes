// the latest Inspections of each inspection Topic, which decide when its next scheduled Inspection is due

import type { ScheduledInspectionHistoryRow } from "@carlnotes/contracts/inspectionSchedule"
import { desc, inArray, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { inspections } from "./schema/inspections"

// how many of a Topic's latest Inspections the schedule reads
const SCHEDULE_INSPECTION_COUNT = 32

/**
 * Returns each Topic's latest Inspections, newest first, as the schedule reads them.
 */
export async function loadInspectionHistories(
	topicIds: string[],
	handle: DbHandle = db,
): Promise<Map<string, ScheduledInspectionHistoryRow[]>> {
	// no Topics need no query
	if (topicIds.length === 0) {
		return new Map()
	}

	// each Topic's latest Inspections, ranked newest first within the Topic
	const inspectionRank = sql<number>`row_number() over (partition by ${inspections.topicId} order by ${inspections.startedAt} desc)`
	const rankedInspections = handle
		.select({
			topicId: inspections.topicId,
			trigger: inspections.trigger,
			status: inspections.status,
			startedAt: inspections.startedAt,
			inspectionRank: inspectionRank.as("inspection_rank"),
		})
		.from(inspections)
		.where(inArray(inspections.topicId, topicIds))
		.as("ranked_inspections")

	// the newest of each Topic
	const historyRows = await handle
		.select()
		.from(rankedInspections)
		.where(sql`${rankedInspections.inspectionRank} <= ${SCHEDULE_INSPECTION_COUNT}`)
		.orderBy(desc(rankedInspections.startedAt))

	// group them by Topic, keeping the newest first
	const historyByTopicId = new Map<string, ScheduledInspectionHistoryRow[]>()
	for (const { topicId, trigger, status, startedAt } of historyRows) {
		// a row of a deleted Topic is never asked for
		if (topicId === null) {
			continue
		}
		historyByTopicId.set(topicId, [...(historyByTopicId.get(topicId) ?? []), { trigger, status, startedAt }])
	}
	return historyByTopicId
}
