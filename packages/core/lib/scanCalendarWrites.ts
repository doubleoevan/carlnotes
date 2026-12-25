// a Scan Calendar write as both apps run it: the save, a fresh read, the success toast with the change in the
// estimate and its Undo, and the toast that says in plain words why a write did not save

import type { ScheduleWriteRejection, ScheduleWriteSaved } from "@carlnotes/client/scanCalendarClient"
import { DailyTopicLimitError } from "@carlnotes/client/topicClient"
import type { ScanCalendarEntryKind } from "@carlnotes/contracts/scanCalendar"
import {
	SCAN_CALENDAR_FAILED_SAVE_TEXT,
	SCAN_CALENDAR_FORBIDDEN_TEXT,
	toScheduleRefusalText,
} from "@carlnotes/contracts/scanCalendarRefusals"
import { DAILY_TOPIC_LIMIT_HINTS } from "./saveTopic"
import {
	SCAN_CALENDAR_CONFLICT_TEXT,
	SCAN_CALENDAR_UNDO_LABEL,
	SCAN_CALENDAR_UNDONE_TEXT,
	toEstimateChangeLine,
} from "./scanCalendarCopy"

// a toast in each app: a success with an optional action, and an error that may offer the plans, as the Topic
// editor's daily topic limit toast does
export type ScanCalendarToasts = {
	success: (text: string, action?: { label: string; onPress: () => void }) => void
	error: (text: string, offer?: "plans") => void
}

// a schedule write's result
type ScheduleWriteResult<Saved extends ScheduleWriteSaved> = Saved | ScheduleWriteRejection

// one write: what it sends, its kind of entry, the Topic's estimate the calendar showed, its success toast, the write
// an Undo sends once it saves, the calendar's read, and the toasts
export type ScheduleWriteOptions<Saved extends ScheduleWriteSaved> = {
	write: () => Promise<ScheduleWriteResult<Saved>>
	kind: ScanCalendarEntryKind
	shownEstimateCents: number | null
	successText: string
	// the Undo, and what a write changes on the page
	toUndoWrite?: (saved: Saved) => () => Promise<ScheduleWriteResult<ScheduleWriteSaved>>
	reload: () => Promise<void>
	toasts: ScanCalendarToasts
	canPurchase?: boolean
}

/**
 * Sends a schedule write and shows its toast. A saved write reads the calendar again and shows its success with the
 * change in the Topic's estimate and an Undo if it has one. A stale write reads the calendar again, and any other
 * rejection says why.
 */
export async function runScheduleWrite<Saved extends ScheduleWriteSaved>(
	options: ScheduleWriteOptions<Saved>,
): Promise<ScheduleWriteResult<Saved>> {
	// the write
	const { write, kind, shownEstimateCents, successText, toUndoWrite, reload, toasts, canPurchase = false } = options
	const scheduleWriteResult = await write()

	// a rejection says why, and a stale one reads the calendar again
	if (scheduleWriteResult.status !== "saved") {
		toasts.error(
			toScheduleRejectionText(scheduleWriteResult, kind, canPurchase),
			scheduleWriteResult.status === "dailyTopicLimit" && canPurchase ? "plans" : undefined,
		)
		if (scheduleWriteResult.status === "conflict") {
			void reload()
		}
		return scheduleWriteResult
	}

	// the saved change shows at once, with the estimate's change for its payer
	void reload()
	const savedEstimateCents = scheduleWriteResult.topicEstimate?.monthEstimateCents ?? null
	const estimateLine = toEstimateChangeLine(shownEstimateCents, savedEstimateCents)
	const successToastText = estimateLine ? `${successText} ${estimateLine}` : successText

	// an Undo runs as one more write, whose toast compares with the estimate this one saved
	const undoWrite = toUndoWrite?.(scheduleWriteResult)
	const undoAction = undoWrite && {
		label: SCAN_CALENDAR_UNDO_LABEL,
		onPress: () =>
			void runScheduleWrite({
				write: undoWrite,
				kind,
				shownEstimateCents: savedEstimateCents,
				successText: SCAN_CALENDAR_UNDONE_TEXT,
				reload,
				toasts,
				canPurchase,
			}),
	}
	toasts.success(successToastText, undoAction || undefined)
	return scheduleWriteResult
}

/**
 * Returns why a schedule write did not save, in plain words.
 */
function toScheduleRejectionText(
	rejection: ScheduleWriteRejection,
	kind: ScanCalendarEntryKind,
	canPurchase: boolean,
): string {
	switch (rejection.status) {
		// the move rules, and a stale read
		case "refused":
			return toScheduleRefusalText(rejection.reason, kind)
		case "conflict":
			return SCAN_CALENDAR_CONFLICT_TEXT
		// the Topic editor's own words for the daily topic limit
		case "dailyTopicLimit":
			return `${new DailyTopicLimitError(rejection.dailyTopicLimit).message} ${canPurchase ? DAILY_TOPIC_LIMIT_HINTS.purchase : DAILY_TOPIC_LIMIT_HINTS.gated}`
		case "forbidden":
			return SCAN_CALENDAR_FORBIDDEN_TEXT
		default:
			return SCAN_CALENDAR_FAILED_SAVE_TEXT
	}
}
