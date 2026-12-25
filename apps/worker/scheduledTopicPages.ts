// the Topics scheduled for a Scan now, read a page of scan Topics at a time and put in sweep order with the slot each
// one records, and the Topics of one page of them

import { db } from "@carlnotes/db"
import { loadScheduleChanges } from "@carlnotes/db/scheduleChanges"
import { loadRecordedScheduledSlotAts } from "@carlnotes/db/scheduledScanReads"
import { topics } from "@carlnotes/db/schema/topics"
import { inArray } from "drizzle-orm"
import {
	compareScheduledTopicSlots,
	loadScanTopicScheduleRows,
	SCAN_TOPIC_SCHEDULE_ROWS_PER_READ,
	type ScheduledTopicSlot,
	toScheduledTopicSlots,
} from "./scheduledTopicFilter"
import type { Topic } from "./scheduledTopicScans"

/**
 * Returns the Topics scheduled for a Scan now, with the slot each one records, in sweep order: first Scans, then the
 * earliest slot, then the Topic id. The scan Topics are read 1,000 at a time, each page with its own moves, skips, and
 * recorded slots.
 */
export async function loadScheduledTopicSlots(now: Date): Promise<ScheduledTopicSlot[]> {
	const scheduledTopicSlots: ScheduledTopicSlot[] = []
	let afterTopicId: string | undefined
	while (true) {
		// one page of scan Topics' schedule rows, their recent moves and skips, and the slots they recorded in the past
		// month
		const scheduleRows = await loadScanTopicScheduleRows(afterTopicId)
		const topicIds = scheduleRows.map((scheduleRow) => scheduleRow.topicId)
		const [scheduleChangesByTopicId, recordedScheduledSlotAtsByTopicId] = await Promise.all([
			loadScheduleChanges({ now, topicIds }),
			loadRecordedScheduledSlotAts(topicIds, now),
		])
		scheduledTopicSlots.push(
			...toScheduledTopicSlots({ scheduleRows, recordedScheduledSlotAtsByTopicId, scheduleChangesByTopicId, now }),
		)

		// stop after a short page, which is the last one
		afterTopicId = topicIds.at(-1)
		if (scheduleRows.length < SCAN_TOPIC_SCHEDULE_ROWS_PER_READ) {
			return scheduledTopicSlots.sort(compareScheduledTopicSlots)
		}
	}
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
