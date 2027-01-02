// the Topic and the Scheduled Slot a Schedule Change write edits: the Topic with its schedule, for a user who may edit
// it, the slot of a date with its moves and skips applied, if it has yet to start, and what a write that did not save
// returns

import type { ScheduleChangeRefusalReason } from "@carlnotes/contracts/scanCalendar"
import {
	SCHEDULED_SLOT_LOOKBACK_MS,
	type ScanSchedule,
	type ScheduledSlot,
	type ScheduledSlotChange,
	toScheduledSlots,
} from "@carlnotes/contracts/scanSchedule"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { scans } from "@carlnotes/db/schema/scans"
import { and, eq } from "drizzle-orm"
import { authorizeScheduleEdit, type ScheduleEditRefusal, type ScheduleVersionConflict } from "./scheduleVersions"
import { loadTopicScheduledSlotSchedule, type TopicScheduledSlotSchedule } from "./topicScheduledSlotSchedules"

// a Schedule Change write that did not save: a Topic the user may not see, one they may not edit, a change the rules
// refuse, or a write from a stale read
export type UnsavedScheduleWrite =
	| ScheduleEditRefusal
	| { status: "refused"; reason: ScheduleChangeRefusalReason }
	| ScheduleVersionConflict

// a Topic the user may edit, with a schedule that has slots
export type EditableTopicScheduledSlotSchedule = TopicScheduledSlotSchedule & { schedule: ScanSchedule }

/**
 * Returns the Topic with its schedule, for a user who may edit it. A Topic the user may not see reads as missing, and
 * one with no slots, an inspection Topic that starts on a push, has none to change.
 */
export async function loadEditableTopicScheduledSlotSchedule(
	userId: string,
	topicId: string,
	now: Date,
): Promise<EditableTopicScheduledSlotSchedule | UnsavedScheduleWrite> {
	// a Topic the user may not see reads as missing, so a private Topic's existence stays hidden
	const topicScheduledSlotSchedule = await loadTopicScheduledSlotSchedule(topicId, now)
	const scheduleEditRefusal = await authorizeScheduleEdit(userId, topicScheduledSlotSchedule?.topic)
	if (!topicScheduledSlotSchedule || scheduleEditRefusal) {
		return scheduleEditRefusal ?? { status: "missing" }
	}

	// a schedule with no slots has none to change
	const { schedule } = topicScheduledSlotSchedule
	return schedule ? { ...topicScheduledSlotSchedule, schedule } : { status: "refused", reason: "noScheduledSlot" }
}

/**
 * Returns the slot of a date with its moves and skips applied, if it has yet to start. One that has started is running
 * or past.
 */
export async function loadChangeableScheduledSlot(
	{ topic, schedule, scheduleChanges: scheduledSlotChanges }: EditableTopicScheduledSlotSchedule,
	scheduledSlotDate: string,
	now: Date,
): Promise<ScheduledSlot | UnsavedScheduleWrite> {
	// the slot the schedule names on that date, wherever a move took it
	const scheduledSlot = toScheduledSlotOfDate(schedule, scheduledSlotChanges, scheduledSlotDate)
	if (!scheduledSlot) {
		return { status: "refused", reason: "noScheduledSlot" }
	}
	if (scheduledSlot.startsAt > now) {
		return scheduledSlot
	}

	// a slot that has started is running if its Topic has a Scan or Inspection going, and past if not
	const runningTable = isInspectionTopic(topic) ? inspections : scans
	const [runningRun] = await db
		.select({ id: runningTable.id })
		.from(runningTable)
		.where(and(eq(runningTable.topicId, topic.id), eq(runningTable.status, "running")))
		.limit(1)
	return { status: "refused", reason: runningRun ? "running" : "past" }
}

/**
 * Returns the slot a schedule names on a date, with its moves and skips applied, or null if the date holds none.
 */
export function toScheduledSlotOfDate(
	schedule: ScanSchedule,
	scheduledSlotChanges: ScheduledSlotChange[],
	scheduledSlotDate: string,
): ScheduledSlot | null {
	const dateMs = Date.parse(`${scheduledSlotDate}T00:00:00Z`)
	const scheduledSlots = toScheduledSlots({
		schedule,
		scheduleChanges: scheduledSlotChanges,
		from: new Date(dateMs - SCHEDULED_SLOT_LOOKBACK_MS),
		to: new Date(dateMs + SCHEDULED_SLOT_LOOKBACK_MS),
	})
	return scheduledSlots.find((scheduledSlot) => scheduledSlot.scheduledSlotDate === scheduledSlotDate) ?? null
}
