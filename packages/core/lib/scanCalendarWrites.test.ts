// a calendar write's toasts: the success with the estimate's change and an Undo, the Undo's own toast, a teammate's
// plain toast, and the conflict that reads the calendar again
import { expect, jest, test } from "bun:test"
import type { ScheduleWriteRejection, ScheduleWriteSaved } from "@carlnotes/client/scanCalendarClient"
import { SCAN_CALENDAR_CONFLICT_TEXT, SCAN_CALENDAR_UNDO_LABEL, SCAN_CALENDAR_UNDONE_TEXT } from "./scanCalendarCopy"
import { runScheduleWrite, type ScheduleWriteOptions } from "./scanCalendarWrites"

// a saved write at a month's estimate, or none for a teammate who does not pay
const toTestScheduleWriteSaved = (
	monthEstimateCents: number | null,
): ScheduleWriteSaved & { scheduleChangeId: string } => ({
	status: "saved",
	scheduleChangeId: "change-1",
	scheduleVersion: 4,
	topicEstimate:
		monthEstimateCents === null
			? null
			: {
					topicId: "topic-coffee",
					monthCostCents: 812,
					scheduledLeftCount: 21,
					monthEstimateCents,
				},
})

// a write's options with fake toasts and a counted read, and the toasts it showed
function toWriteOptions(
	options: Partial<ScheduleWriteOptions<ReturnType<typeof toTestScheduleWriteSaved>>> &
		Pick<ScheduleWriteOptions<ReturnType<typeof toTestScheduleWriteSaved>>, "write">,
): {
	toasts: { success: ReturnType<typeof jest.fn>; error: ReturnType<typeof jest.fn> }
	reload: ReturnType<typeof jest.fn>
	options: ScheduleWriteOptions<ReturnType<typeof toTestScheduleWriteSaved>>
} {
	const toasts = { success: jest.fn(), error: jest.fn() }
	const reload = jest.fn(async () => {})
	return {
		toasts,
		reload,
		options: {
			kind: "scan" as const,
			shownEstimateCents: 3848,
			successText: "Skipped Thursday's brew.",
			reload,
			toasts,
			...options,
		},
	}
}

test("a skip's toast names the estimate's drop and offers an Undo, whose own toast names the rise back", async () => {
	// the skip saves one Scan less
	const undoWrite = jest.fn(async () => toTestScheduleWriteSaved(3848))
	const { toasts, reload, options } = toWriteOptions({
		write: async () => toTestScheduleWriteSaved(3710),
		toUndoWrite: () => undoWrite,
	})
	await runScheduleWrite(options)
	expect(reload).toHaveBeenCalledTimes(1)
	const [text, action] = toasts.success.mock.calls[0] ?? []
	expect(text).toBe("Skipped Thursday's brew. About $1.38 less this month.")
	expect(action?.label).toBe(SCAN_CALENDAR_UNDO_LABEL)

	// the Undo sends its write and compares with the skip's estimate
	action?.onPress()
	await Promise.resolve()
	await Promise.resolve()
	expect(undoWrite).toHaveBeenCalledTimes(1)
	expect(toasts.success.mock.calls[1]?.[0]).toBe(`${SCAN_CALENDAR_UNDONE_TEXT} About $1.38 more this month.`)
})

test("a move inside its period keeps the estimate, so its toast says no dollars", async () => {
	const { toasts, options } = toWriteOptions({
		write: async () => toTestScheduleWriteSaved(3848),
		successText: "Moved to Thursday at 11:00 AM.",
	})
	await runScheduleWrite(options)
	expect(toasts.success.mock.calls[0]?.[0]).toBe("Moved to Thursday at 11:00 AM.")
})

test("a teammate who does not pay sees no dollars", async () => {
	const { toasts, options } = toWriteOptions({
		write: async () => toTestScheduleWriteSaved(null),
		shownEstimateCents: null,
	})
	await runScheduleWrite(options)
	expect(toasts.success.mock.calls[0]?.[0]).toBe("Skipped Thursday's brew.")
})

test("a stale write says someone else changed the schedule and reads the calendar again", async () => {
	const conflict: ScheduleWriteRejection = { status: "conflict" }
	const { toasts, reload, options } = toWriteOptions({ write: async () => conflict })
	expect(await runScheduleWrite(options)).toEqual(conflict)
	expect(toasts.error).toHaveBeenCalledWith(SCAN_CALENDAR_CONFLICT_TEXT, undefined)
	expect(toasts.success).not.toHaveBeenCalled()
	expect(reload).toHaveBeenCalledTimes(1)
})

test("the daily topic limit offers the plans where the store sells them, and only names a fix where it does not", async () => {
	// a user who can buy a bigger plan
	const limited: ScheduleWriteRejection = { status: "dailyTopicLimit", dailyTopicLimit: 2 }
	const { toasts, options } = toWriteOptions({ write: async () => limited, canPurchase: true })
	await runScheduleWrite(options)
	expect(toasts.error.mock.calls[0]?.[1]).toBe("plans")

	// a user who cannot
	const gated = toWriteOptions({ write: async () => limited, canPurchase: false })
	await runScheduleWrite(gated.options)
	expect(gated.toasts.error.mock.calls[0]?.[1]).toBeUndefined()
})
