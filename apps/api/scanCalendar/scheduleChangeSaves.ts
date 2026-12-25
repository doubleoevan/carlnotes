// the calendar's Schedule Change saves: a move or a skip of one Scheduled Slot, and a move of them all. Each is for a
// user who may edit the Topic, and each is guarded by the schedule version the writer read

import type { ScheduledSlotChangeKind } from "@carlnotes/contracts/enums"
import type {
	ScheduleChangePayload,
	ScheduleChangePrevious,
	StoredScheduledSlotChange,
} from "@carlnotes/contracts/scanCalendar"
import {
	canMoveAllScheduledSlots,
	type MovedSchedule,
	toMovedSchedule,
	toScheduleChangeRefusal,
} from "@carlnotes/contracts/scheduleChangeRules"
import { type DbTransaction, db } from "@carlnotes/db"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, eq, ne } from "drizzle-orm"
import { saveTopicSchedule } from "../topic/saveTopicSchedule"
import {
	type EditableTopicScheduledSlotSchedule,
	loadChangeableScheduledSlot,
	loadEditableTopicScheduledSlotSchedule,
	type UnsavedScheduleWrite,
} from "./editableScheduledSlots"
import { bumpScheduleVersion, lockScheduleVersion } from "./scheduleVersions"

// a saved Schedule Change and the Topic's new schedule version
type ScheduleChangeSaved = { status: "saved"; scheduleChangeId: string; scheduleVersion: number }
/**
 * Saves a move or a skip of one Scheduled Slot, or a move of them all from a drop, for a user who may edit the Topic.
 * A move follows the move rules, a slot that has started is refused, and a move of them all rewrites the schedule and
 * clears the moves that have yet to run.
 */
export async function saveScheduleChange({
	userId,
	topicId,
	payload,
	now = new Date(),
}: {
	userId: string
	topicId: string
	payload: ScheduleChangePayload
	now?: Date
}): Promise<ScheduleChangeSaved | UnsavedScheduleWrite> {
	// the Topic the user may edit
	const topicScheduledSlotSchedule = await loadEditableTopicScheduledSlotSchedule(userId, topicId, now)
	if ("status" in topicScheduledSlotSchedule) {
		return topicScheduledSlotSchedule
	}

	// the slot the change names, which has yet to start
	const { schedule, scheduleChanges: scheduledSlotChanges } = topicScheduledSlotSchedule
	const scheduledSlot = await loadChangeableScheduledSlot(topicScheduledSlotSchedule, payload.scheduledSlotDate, now)
	if ("status" in scheduledSlot) {
		return scheduledSlot
	}

	// a move follows the move rules, and a move of them all may land on a time that has passed
	const movedTo = payload.kind === "skip" ? null : new Date(payload.movedTo)
	const isMoveAll = payload.kind === "moveAll"
	const refusal =
		movedTo &&
		toScheduleChangeRefusal({ schedule, scheduleChanges: scheduledSlotChanges, scheduledSlot, movedTo, now, isMoveAll })
	if (refusal) {
		return { status: "refused", reason: refusal }
	}

	// a weekdays slot moved off its day can only move alone
	if (isMoveAll && movedTo && !canMoveAllScheduledSlots(schedule, scheduledSlot, movedTo)) {
		return { status: "refused", reason: "otherDay" }
	}

	// a writer who read another version saves nothing
	const saveResult = await db.transaction(async (transaction) => {
		const conflict = await lockScheduleVersion(transaction, topicId, payload.scheduleVersion)
		if (conflict) {
			return conflict
		}

		// a move or a skip of one slot, or a move of them all
		const scheduledSlotChange = { userId, topicId, scheduledSlotDate: payload.scheduledSlotDate }
		if (payload.kind !== "moveAll") {
			return saveScheduledSlotChange(transaction, { ...scheduledSlotChange, kind: payload.kind, movedTo })
		}
		return saveMoveAll(transaction, {
			...scheduledSlotChange,
			topicScheduledSlotSchedule,
			movedTo: new Date(payload.movedTo),
			timeZone: payload.timeZone,
			scheduleVersion: payload.scheduleVersion,
			now,
		})
	})

	// a move of them all changes the sentence the cached copies of the Topic show
	if (payload.kind === "moveAll" && saveResult.status === "saved") {
		await refreshChangedTopic({
			savedTopic: topicScheduledSlotSchedule.topic,
			previousTopic: topicScheduledSlotSchedule.topic,
		})
	}

	// count the saved move, skip, or move of them all
	if (saveResult.status === "saved") {
		trackEvent("schedule_change_saved", userId, { topicId, kind: payload.kind })
	}
	return saveResult
}
// save a move or a skip of one slot over the change it replaces, which Undo puts back
async function saveScheduledSlotChange(
	transaction: DbTransaction,
	{
		userId,
		topicId,
		scheduledSlotDate,
		kind,
		movedTo,
	}: {
		userId: string
		topicId: string
		scheduledSlotDate: string
		kind: ScheduledSlotChangeKind
		movedTo: Date | null
	},
): Promise<ScheduleChangeSaved> {
	// the move or the skip of the same slot that this one replaces
	const [replacedRow] = await transaction
		.delete(scheduleChanges)
		.where(
			and(
				eq(scheduleChanges.topicId, topicId),
				eq(scheduleChanges.scheduledSlotDate, scheduledSlotDate),
				ne(scheduleChanges.kind, "moveAll"),
			),
		)
		.returning({ kind: scheduleChanges.kind, movedTo: scheduleChanges.movedTo })
	const replacedScheduleChange: StoredScheduledSlotChange | null =
		replacedRow && replacedRow.kind !== "moveAll"
			? { kind: replacedRow.kind, scheduledSlotDate, movedTo: replacedRow.movedTo?.toISOString() ?? null }
			: null

	// the new change
	const previous: ScheduleChangePrevious = { replacedScheduleChange }
	const [savedRow] = await transaction
		.insert(scheduleChanges)
		.values({ topicId, userId, kind, scheduledSlotDate, movedTo, previous })
		.returning({ id: scheduleChanges.id })
	if (!savedRow) {
		throw new Error("failed to save a schedule change")
	}

	// the change's id and the Topic's next version
	const scheduleVersion = await bumpScheduleVersion(transaction, topicId)
	return { status: "saved", scheduleChangeId: savedRow.id, scheduleVersion }
}

// save the schedule a move of them all rewrites, with a record of the schedule before it and the moves its save
// cleared. A drop that leaves the schedule as it was saves a move of that one slot to its own time
async function saveMoveAll(
	transaction: DbTransaction,
	{
		userId,
		topicId,
		scheduledSlotDate,
		topicScheduledSlotSchedule: { topic, schedule },
		movedTo,
		timeZone,
		scheduleVersion,
		now,
	}: {
		userId: string
		topicId: string
		scheduledSlotDate: string
		topicScheduledSlotSchedule: EditableTopicScheduledSlotSchedule
		// the dropped instant and the time zone it was dropped in
		movedTo: Date
		timeZone: string
		scheduleVersion: number
		now: Date
	},
): Promise<ScheduleChangeSaved | UnsavedScheduleWrite> {
	// the schedule before the move, which Undo restores, and the one the drop names
	const { scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone, scheduledWeekStart } = schedule
	const previousSchedule: MovedSchedule = {
		scheduledTime,
		scheduledDayOfWeek,
		scheduledWeekOfMonth,
		scheduledTimeZone,
		scheduledWeekStart,
	}
	const scheduleFields = toMovedSchedule({ schedule, movedTo, timeZone })
	const scheduleSave = await saveTopicSchedule(transaction, { topic, scheduleFields, scheduleVersion, now })

	// a conflict saves nothing
	if (scheduleSave.status === "conflict") {
		return scheduleSave
	}

	// a drop that leaves the schedule as it was moves its one slot, if its time has yet to come
	if (scheduleSave.status === "unchanged" && movedTo <= now) {
		return { status: "refused", reason: "past" }
	}
	if (scheduleSave.status === "unchanged") {
		return saveScheduledSlotChange(transaction, { userId, topicId, scheduledSlotDate, kind: "move", movedTo })
	}

	// the record of the move of them all, which Undo and the news read
	const previous: ScheduleChangePrevious = {
		schedule: previousSchedule,
		clearedScheduleChanges: scheduleSave.clearedScheduleChanges,
	}
	const [savedRow] = await transaction
		.insert(scheduleChanges)
		.values({ topicId, userId, kind: "moveAll", scheduledSlotDate: null, movedTo, previous })
		.returning({ id: scheduleChanges.id })

	// the record's id and the version the schedule save bumped
	if (!savedRow) {
		throw new Error("failed to save a schedule change")
	}
	return { status: "saved", scheduleChangeId: savedRow.id, scheduleVersion: scheduleSave.scheduleVersion }
}
