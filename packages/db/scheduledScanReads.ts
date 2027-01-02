// the reads of a scan Topic's schedule that the scan sweep and the calendar share: what counts as a completed Scan, the
// Scheduled Slots each Topic's completed scheduled Scans recorded, and whether an owner is past the daily Scans cutoff

import { SCHEDULED_SLOT_LOOKBACK_MS } from "@carlnotes/contracts/scanSchedule"
import { DAY_MS, HOUR_MS, toUtcMonth } from "@carlnotes/contracts/time"
import { type ReportedStage, reportError } from "@carlnotes/server/monitoring"
import { and, gte, isNotNull, sql } from "drizzle-orm"
import { db } from "./index"
import { loadDailyScansCutoffPassedByUserId } from "./monthlyBudgetCutoffs"
import { cacheJsonBatch } from "./redis"
import { scans } from "./schema/scans"

// how far back a recorded slot is read: as far as a slot can still be due, and a day more because a Scan that recorded
// a slot just before that span still counts in the period the due slot is in
const RECORDED_SCHEDULED_SLOT_LOOKBACK_MS = SCHEDULED_SLOT_LOOKBACK_MS + DAY_MS

const SLOT_TOPIC_BATCH_SIZE = 500
const RECORDED_SLOT_PAGE_SIZE = 500

// how long an owner's daily Scans cutoff result stays in Redis: an hour
const DAILY_SCANS_CUTOFF_TTL_MS = HOUR_MS

// a completed Scan: a running Scan records nothing, and neither does a failed one that was dispatched and never picked
// up
export const isCompletedScan = sql`${scans.status} <> 'running' and not (${scans.status} = 'failed' and ${scans.dispatchedAt} is not null and ${scans.pickedUpAt} is null)`

/**
 * Returns the Scheduled Slots that each Topic's completed scheduled Scans recorded in the past month and a day, for the
 * Topics named, or for every Topic if the ids are null.
 */
export async function loadRecordedScheduledSlotAts(topicIds: string[] | null, now: Date): Promise<Map<string, Date[]>> {
	// Keep each Topic in one batch, even if the caller repeated an ID.
	const recorded = new Map<string, Date[]>()
	const since = new Date(now.getTime() - RECORDED_SCHEDULED_SLOT_LOOKBACK_MS)
	if (topicIds === null) {
		await readRecordedSlots(null, since, recorded)
		return recorded
	}

	// Bound the ID filter independently of the number of slots per Topic.
	const uniqueTopics = [...new Set(topicIds)]
	for (let start = 0; start < uniqueTopics.length; start += SLOT_TOPIC_BATCH_SIZE) {
		await readRecordedSlots(uniqueTopics.slice(start, start + SLOT_TOPIC_BATCH_SIZE), since, recorded)
	}
	return recorded
}

type RecordedSlot = { topicId: string | null; scheduledSlotAt: string; scanId: string }

async function readRecordedSlots(topicIds: string[] | null, since: Date, recorded: Map<string, Date[]>) {
	const topicFilter = topicIds ? sql`${scans.topicId} = any(${sql.param(topicIds)}::text[])` : isNotNull(scans.topicId)
	let last: RecordedSlot | undefined
	for (;;) {
		// Resume at database precision. Several Scans may record the same slot.
		const after = last
			? sql`(${scans.topicId},${scans.scheduledSlotAt},${scans.id}) >
      (${last.topicId},${last.scheduledSlotAt}::timestamptz,${last.scanId})`
			: undefined
		const filter = and(topicFilter, gte(scans.scheduledSlotAt, since), isCompletedScan, after)

		// Keep the full timestamp until the next cursor is known.
		const page: RecordedSlot[] = await db
			.select({
				topicId: scans.topicId,
				scheduledSlotAt: sql<string>`${scans.scheduledSlotAt}::text`,
				scanId: scans.id,
			})
			.from(scans)
			.where(filter)
			// Match the cursor's tie break for repeated attempts at one slot.
			.orderBy(scans.topicId, scans.scheduledSlotAt, scans.id)
			.limit(RECORDED_SLOT_PAGE_SIZE)

		// Include every recorded slot so the next sweep cannot schedule it again.
		for (const { topicId, scheduledSlotAt } of page) {
			if (!topicId) {
				continue
			}
			const slots = recorded.get(topicId) ?? []
			slots.push(new Date(scheduledSlotAt))
			recorded.set(topicId, slots)
		}

		// Stop only after the final partial page.
		if (page.length < RECORDED_SLOT_PAGE_SIZE) {
			return
		}
		last = page.at(-1)
	}
}

/**
 * Returns the owners whose spend is past the daily Scans cutoff. Each result is cached in Redis for an hour under the
 * owner and the UTC month, and the owners Redis does not hold are read together. A failed read is logged and reported
 * under the stage, and no owner is past the cutoff, so their daily Topics scan daily.
 */
export async function loadDailyScansCutoffOwnerIds({
	ownerIds,
	now,
	stage,
}: {
	ownerIds: string[]
	now: Date
	stage: ReportedStage
}): Promise<Set<string>> {
	try {
		const isCutoffPassedByOwnerId = await cacheJsonBatch({
			ids: ownerIds,
			toKey: (ownerId) => `daily-scans-cutoff:${toUtcMonth(now)}:${ownerId}`,
			ttlMs: DAILY_SCANS_CUTOFF_TTL_MS,
			loadMissing: loadDailyScansCutoffPassedByUserId,
		})
		return new Set(ownerIds.filter((ownerId) => isCutoffPassedByOwnerId.get(ownerId)))
	} catch (error) {
		// report the failed read and leave every owner below the cutoff
		console.error("could not read the daily scans cutoffs", error)
		reportError(error, stage, { read: "the daily scans cutoffs" })
		return new Set()
	}
}
