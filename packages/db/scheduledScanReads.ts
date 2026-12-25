// the reads of a scan Topic's schedule that the scan sweep and the calendar share: what counts as a completed Scan, the
// Scheduled Slots each Topic's completed scheduled Scans recorded, and whether an owner is past the daily Scans cutoff

import { SCHEDULED_SLOT_LOOKBACK_MS } from "@carlnotes/contracts/scanSchedule"
import { DAY_MS, HOUR_MS, toUtcMonth } from "@carlnotes/contracts/time"
import { type ReportedStage, reportError } from "@carlnotes/server/monitoring"
import { and, gte, inArray, sql } from "drizzle-orm"
import { db } from "./index"
import { loadDailyScansCutoffPassedByUserId } from "./monthlyBudgetCutoffs"
import { cacheJsonBatch } from "./redis"
import { scans } from "./schema/scans"

// how far back a recorded slot is read: as far as a slot can still be due, and a day more because a Scan that recorded
// a slot just before that span still counts in the period the due slot is in
const RECORDED_SCHEDULED_SLOT_LOOKBACK_MS = SCHEDULED_SLOT_LOOKBACK_MS + DAY_MS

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
	// an empty list of Topics reads nothing
	const recordedScheduledSlotAtsByTopicId = new Map<string, Date[]>()
	if (topicIds?.length === 0) {
		return recordedScheduledSlotAtsByTopicId
	}

	// the recorded slots, grouped by Topic
	const spentRows = await db
		.select({ topicId: scans.topicId, scheduledSlotAt: scans.scheduledSlotAt })
		.from(scans)
		.where(
			and(
				topicIds ? inArray(scans.topicId, topicIds) : undefined,
				gte(scans.scheduledSlotAt, new Date(now.getTime() - RECORDED_SCHEDULED_SLOT_LOOKBACK_MS)),
				isCompletedScan,
			),
		)

	// keyed by the Topic
	for (const { topicId, scheduledSlotAt } of spentRows) {
		if (topicId && scheduledSlotAt) {
			// add the slot to its Topic's list
			const recordedScheduledSlotAts = recordedScheduledSlotAtsByTopicId.get(topicId) ?? []
			recordedScheduledSlotAts.push(scheduledSlotAt)
			recordedScheduledSlotAtsByTopicId.set(topicId, recordedScheduledSlotAts)
		}
	}
	return recordedScheduledSlotAtsByTopicId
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
