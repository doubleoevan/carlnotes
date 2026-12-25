// the Scan Calendar's actions on its entries: a press, which loads the schedule card, a drop with the dialog that asks
// how far it goes, the card's move of one slot, a skip, its undo, and the card's save, each with its toast and an Undo
import { toDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import {
	type ScheduleWriteRejection,
	type ScheduleWriteSaved,
	sendScheduleChange,
	sendTopicSchedule,
	sendUndoScheduleChange,
} from "@carlnotes/client/scanCalendarClient"
import {
	type ScanCalendarEntry,
	type ScanCalendarResponse,
	type ScanCalendarTopic,
	toScanCalendarEntryKind,
} from "@carlnotes/contracts/scanCalendar"
import { PUSH_SCHEDULE_SENTENCE, toScheduleSentence } from "@carlnotes/contracts/scheduleLabels"
import { useState } from "react"
import {
	toMovedAllToastText,
	toMovedToastText,
	toPausedToastText,
	toPutBackToastText,
	toSkippedToastText,
} from "../lib/scanCalendarCopy"
import { toDropDecision, toMovePayload, toQuarterHour } from "../lib/scanCalendarDrops"
import type { ScanCalendarScheduleDraft } from "../lib/scanCalendarScheduleDraft"
import { runScheduleWrite, type ScanCalendarToasts, type ScheduleWriteOptions } from "../lib/scanCalendarWrites"

// an entry with its Topic, a drop waiting on the dialog, and the entry a press loaded into the schedule card
type ScanCalendarEntryAndTopic = { entry: ScanCalendarEntry; topic: ScanCalendarTopic }
// a drop waiting on the dialog, and whether its one slot may move there, which a time that has passed may not
type PendingMove = ScanCalendarEntryAndTopic & { movedTo: Date; canMoveOne: boolean }
type PressedEntry = { topicId: string; entryId: string }

// the card's Topic and the entry it opened from, the slot its section changes, the drop waiting on the dialog, the
// past Scan whose note is open, the device's time zone, the entry lookup, and the actions
export type ScanCalendarActions = {
	scheduleTopic: ScanCalendarTopic | null
	pressedEntry: ScanCalendarEntry | null
	scheduledSlotEntry: ScanCalendarEntry | null
	pendingMove: PendingMove | null
	scanNoteEntry: ScanCalendarEntryAndTopic | null
	deviceTimeZone: string
	toEntryAndTopic: (entryId: string) => ScanCalendarEntryAndTopic | null
	// the actions
	pressEntry: (entryId: string) => void
	dropEntry: (entryId: string, startsAt: Date) => void
	moveOne: (entryAndTopic: ScanCalendarEntryAndTopic, movedTo: Date) => Promise<void>
	moveAll: (entryAndTopic: ScanCalendarEntryAndTopic, movedTo: Date) => Promise<void>
	cancelMove: () => void
	skipEntry: (entryAndTopic: ScanCalendarEntryAndTopic) => void
	putBackEntry: (entryAndTopic: ScanCalendarEntryAndTopic) => void
	saveScheduleCardFields: (topic: ScanCalendarTopic, draft: ScanCalendarScheduleDraft) => Promise<boolean>
	openScanNote: (entryAndTopic: ScanCalendarEntryAndTopic) => void
	closeScanNote: () => void
}

// the calendar's read, the app's toasts, and the clock a story fixes
type ScanCalendarActionsOptions = {
	scanCalendar: ScanCalendarResponse | null
	reload: () => Promise<void>
	toasts: ScanCalendarToasts
	canPurchase: boolean
	now?: Date
}

/**
 * Returns the Scan Calendar's actions and what they have open: the Topic the schedule card shows with its slot, the
 * drop the dialog asks about, and a past Scan's note.
 */
export function useScanCalendarActions({
	scanCalendar,
	reload,
	toasts,
	canPurchase,
	now,
}: ScanCalendarActionsOptions): ScanCalendarActions {
	// the entry a press loaded, the drop the dialog asks about, and the past Scan whose note is open
	const [pressed, setPressed] = useState<PressedEntry | null>(null)
	const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
	const [scanNoteEntry, setScanNoteEntry] = useState<ScanCalendarEntryAndTopic | null>(null)

	// the entries, the device's time zone, and the clock
	const scanCalendarEntries = scanCalendar?.entries ?? []
	const deviceTimeZone = toDeviceTimeZone()
	const toNow = (): Date => now ?? new Date()

	// an entry and its Topic by the entry's id, among the range's entries and each Topic's next slot
	const toEntryAndTopic = (entryId: string): ScanCalendarEntryAndTopic | null => {
		const scanCalendarEntry =
			scanCalendarEntries.find(({ id }) => id === entryId) ??
			scanCalendar?.topics.find(({ nextEntry }) => nextEntry?.id === entryId)?.nextEntry
		const entryTopic = scanCalendarEntry && scanCalendar?.topics.find(({ id }) => id === scanCalendarEntry.topicId)
		return scanCalendarEntry && entryTopic ? { entry: scanCalendarEntry, topic: entryTopic } : null
	}

	// the card's Topic, the entry it opened from, and the slot it changes: the Topic's next
	const scheduleTopic = scanCalendar?.topics.find(({ id }) => id === pressed?.topicId) ?? null
	const pressedEntry = pressed ? (toEntryAndTopic(pressed.entryId)?.entry ?? null) : null
	const scheduledSlotEntry = scheduleTopic?.nextEntry ?? null

	// a write with its toast, at the estimate the calendar read
	const runWrite = <Saved extends ScheduleWriteSaved>(
		topic: ScanCalendarTopic,
		kind: ScanCalendarEntry["kind"],
		options: Pick<ScheduleWriteOptions<Saved>, "write" | "successText" | "toUndoWrite">,
	): Promise<Saved | ScheduleWriteRejection> =>
		runScheduleWrite({
			...options,
			kind,
			shownEstimateCents:
				scanCalendar?.estimate?.topics.find(({ topicId }) => topicId === topic.id)?.monthEstimateCents ?? null,
			reload,
			toasts,
			canPurchase,
		})

	// a move of one slot, with an Undo. The dialog closes once it is sent
	const moveOne = async ({ entry, topic }: ScanCalendarEntryAndTopic, movedTo: Date): Promise<void> => {
		setPendingMove(null)
		await runWrite(topic, entry.kind, {
			write: () => sendScheduleChange(topic.id, toMovePayload({ entry, topic, movedTo })),
			successText: toMovedToastText(movedTo),
			toUndoWrite: (saved) => () => sendUndoScheduleChange(topic.id, saved.scheduleChangeId, saved.scheduleVersion),
		})
	}

	// a move of them all from the drop, read in the device's time zone, with an Undo
	const moveAll = async ({ entry, topic }: ScanCalendarEntryAndTopic, movedTo: Date): Promise<void> => {
		setPendingMove(null)
		await runWrite(topic, entry.kind, {
			write: () => sendScheduleChange(topic.id, toMovePayload({ entry, topic, movedTo, deviceTimeZone })),
			successText: toMovedAllToastText(entry.kind),
			toUndoWrite: (saved) => () => sendUndoScheduleChange(topic.id, saved.scheduleChangeId, saved.scheduleVersion),
		})
	}

	// a drop on the quarter hour it snaps to, which loads its Topic in the schedule card: a refusal says why and the
	// entry goes back, a weekdays slot off its day moves alone, and any other waits at the drop for the dialog, which
	// offers a time that has passed only them all
	const dropEntry = (entryId: string, startsAt: Date): void => {
		const entryAndTopic = toEntryAndTopic(entryId)
		if (!entryAndTopic) {
			return
		}

		// the dropped entry's Topic loads the schedule card, as a press does, and a refusal's toast says why for the
		// snapped drop
		setPressed({ topicId: entryAndTopic.topic.id, entryId })
		const movedTo = toQuarterHour(startsAt)
		const dropDecision = toDropDecision({ ...entryAndTopic, entries: scanCalendarEntries, movedTo, now: toNow() })
		if (dropDecision.kind === "refused") {
			toasts.error(dropDecision.text)
			return
		}

		// a move of the one slot at once, or the dialog's question
		if (dropDecision.kind === "moveOne") {
			void moveOne(entryAndTopic, movedTo)
			return
		}
		setPendingMove({ ...entryAndTopic, movedTo, canMoveOne: dropDecision.kind === "askMoveChoice" })
	}

	// a skip, with an Undo that puts it back
	const skipEntry = ({ entry, topic }: ScanCalendarEntryAndTopic): void => {
		const scheduledSlotDate = entry.scheduledSlotDate ?? ""
		void runWrite(topic, entry.kind, {
			write: () =>
				sendScheduleChange(topic.id, { kind: "skip", scheduledSlotDate, scheduleVersion: topic.scheduleVersion }),
			successText: toSkippedToastText(entry.kind, new Date(entry.startsAt)),
			toUndoWrite: (saved) => () => sendUndoScheduleChange(topic.id, saved.scheduleChangeId, saved.scheduleVersion),
		})
	}

	// a skip's undo, with an Undo that skips it again
	const putBackEntry = ({ entry, topic }: ScanCalendarEntryAndTopic): void => {
		const scheduleChangeId = entry.scheduleChange?.id ?? ""
		const scheduledSlotDate = entry.scheduledSlotDate ?? ""
		void runWrite(topic, entry.kind, {
			write: () => sendUndoScheduleChange(topic.id, scheduleChangeId, topic.scheduleVersion),
			successText: toPutBackToastText(entry.kind, new Date(entry.startsAt)),
			toUndoWrite: (saved) => () =>
				sendScheduleChange(topic.id, { kind: "skip", scheduledSlotDate, scheduleVersion: saved.scheduleVersion }),
		})
	}

	// the card's fields and pause, saved at once through the Topic edit's rules, and whether the save went through
	const saveScheduleCardFields = async (
		topic: ScanCalendarTopic,
		draft: ScanCalendarScheduleDraft,
	): Promise<boolean> => {
		// the toast names the pause, a start on each push, or the new schedule's sentence
		const kind = toScanCalendarEntryKind(topic)
		const frequency = draft.scheduledFrequency ?? draft.frequency
		const isPausing = draft.isSchedulePaused === true && !topic.isSchedulePaused
		const scheduleSentence = frequency === "push" ? PUSH_SCHEDULE_SENTENCE : toScheduleSentence({ ...draft, frequency })
		const saveScheduleResult = await runWrite(topic, kind, {
			write: () => sendTopicSchedule(topic.id, { ...draft, scheduleVersion: topic.scheduleVersion }),
			successText: isPausing ? toPausedToastText(kind) : `${scheduleSentence}.`,
		})
		return saveScheduleResult.status === "saved"
	}

	return {
		// the card's Topic and slot, the drop the dialog asks about, the open note, the device's time zone, and the
		// lookup
		scheduleTopic,
		pressedEntry,
		scheduledSlotEntry,
		pendingMove,
		scanNoteEntry,
		deviceTimeZone,
		toEntryAndTopic,

		// the actions
		pressEntry: (entryId) => {
			const entryAndTopic = toEntryAndTopic(entryId)
			setPressed(entryAndTopic && { topicId: entryAndTopic.topic.id, entryId })
		},
		dropEntry,
		moveOne,
		moveAll,
		cancelMove: () => setPendingMove(null),
		skipEntry,
		putBackEntry,
		saveScheduleCardFields,
		openScanNote: setScanNoteEntry,
		closeScanNote: () => setScanNoteEntry(null),
	}
}
