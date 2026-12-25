// the Undo of a Schedule Change, which "Put it back" is too, for a user who may edit the Topic and guarded by the
// schedule version the writer read. Beside it, the lookup of a slot's skip, which skip_scan puts back by its date

import type { StoredScheduledSlotChange } from "@carlnotes/contracts/scanCalendar"
import { type DbTransaction, db } from "@carlnotes/db"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, eq, sql } from "drizzle-orm"
import { saveTopicSchedule } from "../topic/saveTopicSchedule"
import {
	type EditableTopicScheduledSlotSchedule,
	loadEditableTopicScheduledSlotSchedule,
	toScheduledSlotOfDate,
	type UnsavedScheduleWrite,
} from "./editableScheduledSlots"
import { bumpScheduleVersion, lockScheduleVersion } from "./scheduleVersions"

// an undone Schedule Change and the Topic's new schedule version
type ScheduleChangeUndone = { status: "undone"; scheduleVersion: number }
/**
 * Undoes a Schedule Change, for Undo and "Put it back". A move or a skip puts back the change it replaced while the
 * time it removes and the time it restores have yet to come. A move of them all restores the schedule before it and
 * the moves it cleared.
 */
export async function undoScheduleChange({
	userId,
	topicId,
	scheduleChangeId,
	scheduleVersion,
	now = new Date(),
}: {
	userId: string
	topicId: string
	scheduleChangeId: string
	scheduleVersion: number
	now?: Date
}): Promise<ScheduleChangeUndone | UnsavedScheduleWrite> {
	// the Topic the user may edit
	const topicScheduledSlotSchedule = await loadEditableTopicScheduledSlotSchedule(userId, topicId, now)
	if ("status" in topicScheduledSlotSchedule) {
		return topicScheduledSlotSchedule
	}

	// the change, on this Topic
	const [scheduleChange] = await db
		.select()
		.from(scheduleChanges)
		.where(and(eq(scheduleChanges.id, scheduleChangeId), eq(scheduleChanges.topicId, topicId)))
	if (!scheduleChange) {
		return { status: "missing" }
	}

	// a move or a skip whose time has come stays
	const { previous } = scheduleChange
	if (
		"replacedScheduleChange" in previous &&
		hasUndoTimePassed(topicScheduledSlotSchedule, scheduleChange, previous, now)
	) {
		return { status: "refused", reason: "past" }
	}

	// a writer who read another version undoes nothing
	const undoResult = await db.transaction(async (transaction): Promise<ScheduleChangeUndone | UnsavedScheduleWrite> => {
		const conflict = await lockScheduleVersion(transaction, topicId, scheduleVersion)
		if (conflict) {
			return conflict
		}

		// the change goes, and what it replaced comes back
		await transaction.delete(scheduleChanges).where(eq(scheduleChanges.id, scheduleChangeId))
		if ("replacedScheduleChange" in previous) {
			await restoreScheduledSlotChanges(transaction, topicId, [previous.replacedScheduleChange], now)
			return { status: "undone", scheduleVersion: await bumpScheduleVersion(transaction, topicId) }
		}

		// a move of them all puts back the schedule before it and the moves it cleared
		const scheduleSave = await saveTopicSchedule(transaction, {
			topic: topicScheduledSlotSchedule.topic,
			scheduleFields: previous.schedule,
			now,
		})
		await restoreScheduledSlotChanges(transaction, topicId, previous.clearedScheduleChanges, now)
		return {
			status: "undone",
			scheduleVersion:
				scheduleSave.status === "saved"
					? scheduleSave.scheduleVersion
					: await bumpScheduleVersion(transaction, topicId),
		}
	})

	// an undone move of them all changes the sentence back
	if (scheduleChange.kind === "moveAll" && undoResult.status === "undone") {
		await refreshChangedTopic({
			savedTopic: topicScheduledSlotSchedule.topic,
			previousTopic: topicScheduledSlotSchedule.topic,
		})
	}

	// count the undone change by its kind
	if (undoResult.status === "undone") {
		trackEvent("schedule_change_undone", userId, { topicId, kind: scheduleChange.kind })
	}
	return undoResult
}

/**
 * Returns the id of the skip of a Topic's slot on a date, or null if that slot is not skipped.
 */
export async function loadSkipScheduleChangeId(topicId: string, scheduledSlotDate: string): Promise<string | null> {
	const [skip] = await db
		.select({ id: scheduleChanges.id })
		.from(scheduleChanges)
		.where(
			and(
				eq(scheduleChanges.topicId, topicId),
				eq(scheduleChanges.scheduledSlotDate, scheduledSlotDate),
				eq(scheduleChanges.kind, "skip"),
			),
		)
	return skip?.id ?? null
}
// whether an Undo of a move or a skip would remove or restore a time that has passed: the moved time it removes, and
// the slot's own time or the earlier move's that it restores
function hasUndoTimePassed(
	{ schedule, scheduleChanges: scheduledSlotChanges }: EditableTopicScheduledSlotSchedule,
	scheduleChange: typeof scheduleChanges.$inferSelect,
	{ replacedScheduleChange }: { replacedScheduleChange: StoredScheduledSlotChange | null },
	now: Date,
): boolean {
	// the slot's own time, if the schedule still names one on its date
	const scheduledSlotDate = scheduleChange.scheduledSlotDate ?? ""
	const scheduledAt = toScheduledSlotOfDate(schedule, scheduledSlotChanges, scheduledSlotDate)?.scheduledAt ?? null

	// the time a skip restores is none, and a move's is its new time
	const restoredAt =
		replacedScheduleChange?.kind === "skip"
			? null
			: replacedScheduleChange?.movedTo
				? new Date(replacedScheduleChange.movedTo)
				: scheduledAt
	return [scheduleChange.movedTo, restoredAt].some((instant) => instant !== null && instant <= now)
}
// put back the moves and skips an Undo restores. A move whose time has passed stays gone, and a slot that has a change
// again keeps it
async function restoreScheduledSlotChanges(
	transaction: DbTransaction,
	topicId: string,
	storedScheduledSlotChanges: (StoredScheduledSlotChange | null)[],
	now: Date,
): Promise<void> {
	// the changes still to come
	const restoredRows = storedScheduledSlotChanges.flatMap((storedScheduledSlotChange) => {
		const movedTo = storedScheduledSlotChange?.movedTo ? new Date(storedScheduledSlotChange.movedTo) : null
		const isScheduleChangeAhead = movedTo === null || movedTo > now
		return storedScheduledSlotChange && isScheduleChangeAhead
			? [
					{
						topicId,
						userId: null,
						kind: storedScheduledSlotChange.kind,
						scheduledSlotDate: storedScheduledSlotChange.scheduledSlotDate,
						movedTo,
						previous: { replacedScheduleChange: null },
					},
				]
			: []
	})
	if (restoredRows.length === 0) {
		return
	}

	// one change for a slot, so one saved since stays
	await transaction
		.insert(scheduleChanges)
		.values(restoredRows)
		.onConflictDoNothing({
			target: [scheduleChanges.topicId, scheduleChanges.scheduledSlotDate],
			where: sql`${scheduleChanges.kind} <> 'moveAll'`,
		})
}
