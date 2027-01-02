// calendar poll tests: a running Scan's status read at its Topic page's rate, a finished Scan's entry changing state
// without waiting for the minute's read, and the stop that ends every read
import { afterEach, expect, jest, test } from "bun:test"
import type { ScanCalendarEntry, ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import { STATUS_FIRST_POLL_MS } from "@carlnotes/contracts/statusReads"
import { focusManager, onlineManager } from "@tanstack/react-query"
import { advancePolls, settle } from "../lib/pollTestFixtures"
import { startScanCalendarPoll } from "./useScanCalendar"

// a calendar with one Scan entry in a state
function toScanCalendar(state: ScanCalendarEntry["state"]): ScanCalendarResponse {
	const entry: ScanCalendarEntry = {
		id: "scan-1",
		topicId: "topic-1",
		kind: "scan",
		state,
		startsAt: "2026-12-09T17:00:00.000Z",
		scanId: "scan-1",
		scheduledSlotDate: null,
		scheduleChange: null,
	}
	return { entries: [entry], topics: [], scansLeftCount: 0, inspectionsLeftCount: 0, estimate: null }
}

// put the real clock and the app's own focus back after each test
afterEach(() => {
	jest.useRealTimers()
	focusManager.setFocused(undefined)
	onlineManager.setOnline(true)
})

test("poll once for mixed entries and reload once when several finish", async () => {
	// Use the same pair twice and include a running Inspection on another Topic.
	jest.useFakeTimers()
	focusManager.setFocused(true)
	const calendar = toScanCalendar("running")
	const scan = calendar.entries[0] as ScanCalendarEntry
	calendar.entries.push(scan, { ...scan, id: "inspection", kind: "inspection", topicId: "other" })
	let calendarReadCount = 0
	let statusReadCount = 0
	// Return a completed calendar on the first successful status check.
	const poll = startScanCalendarPoll({
		readScanCalendar: async () => (++calendarReadCount === 1 ? calendar : toScanCalendar("succeeded")),
		readRunningEntries: async (entries) => {
			statusReadCount++
			expect(entries).toEqual([
				{ kind: "scan", topicId: "topic-1" },
				{ kind: "inspection", topicId: "other" },
			])
			return []
		},
		onScanCalendar: () => {},
		onFailed: () => {},
	})
	await settle()
	// Leave both timers paused while offline or in the background.
	focusManager.setFocused(false)
	onlineManager.setOnline(false)
	await advancePolls({ pollMs: 3000, pollCount: 2 })
	focusManager.setFocused(true)
	await settle()
	expect(statusReadCount).toBe(0)
	// Resume the calendar and status together without a duplicate reload.
	onlineManager.setOnline(true)
	await settle()
	await advancePolls({ pollMs: 3000, pollCount: 2 })
	expect(calendarReadCount).toBe(2)
	expect(statusReadCount).toBe(1)
	poll.stop()
})

test("a failed batch leaves the calendar to its minute read and ignores a late result after stop", async () => {
	// Fail the first batch and hold the next one open.
	jest.useFakeTimers()
	focusManager.setFocused(true)
	const calendar = toScanCalendar("running")
	const last = Promise.withResolvers<[]>()
	let calendarReadCount = 0
	let statusReadCount = 0
	// Count each calendar and status request separately.
	const poll = startScanCalendarPoll({
		readScanCalendar: async () => {
			calendarReadCount++
			return calendar
		},
		readRunningEntries: async () => (++statusReadCount === 1 ? null : last.promise),
		onScanCalendar: () => {},
		onFailed: () => {},
	})
	// Stop checking after failure and let the normal refresh recover.
	await settle()
	await advancePolls({ pollMs: 3000, pollCount: 19 })
	expect([calendarReadCount, statusReadCount]).toEqual([1, 1])
	await advancePolls({ pollMs: 3000, pollCount: 2 })
	expect([calendarReadCount, statusReadCount]).toEqual([2, 2])
	// Discard the response after unmount.
	poll.stop()
	last.resolve([])
	await settle()
	expect(calendarReadCount).toBe(2)
})

test("a day in the background expires an old run but a different run can still start", async () => {
	// Establish the deadline before suspending the screen.
	jest.useFakeTimers()
	focusManager.setFocused(true)
	let statusReadCount = 0
	const calendar = toScanCalendar("running")
	const poll = startScanCalendarPoll({
		readScanCalendar: async () => calendar,
		readRunningEntries: async (entries) => {
			statusReadCount++
			return entries
		},
		onScanCalendar: () => {},
		onFailed: () => {},
	})
	await settle()
	// Resume with the same run after the deadline.
	focusManager.setFocused(false)
	jest.advanceTimersByTime(86_400_000)
	focusManager.setFocused(true)
	await settle()
	await advancePolls({ pollMs: 3000, pollCount: 1 })
	expect(statusReadCount).toBe(0)
	// Allow a replacement run on the same Topic.
	calendar.entries = calendar.entries.map((entry) => ({ ...entry, id: "replacement" }))
	await poll.reload()
	await advancePolls({ pollMs: 3000, pollCount: 1 })
	expect(statusReadCount).toBe(1)
	poll.stop()
})

test("a finished Scan's entry changes state without waiting for the minute's read", async () => {
	// fake timers in a focused tab, a calendar whose Scan runs until its status says it finished
	jest.useFakeTimers()
	focusManager.setFocused(true)
	let scanCalendar = toScanCalendar("running")
	let isRunning = true
	let statusReadCount = 0
	const shownStates: string[] = []
	const poll = startScanCalendarPoll({
		readScanCalendar: async () => scanCalendar,
		readRunningEntries: async (entries) => {
			statusReadCount += 1
			return isRunning ? entries : []
		},
		onScanCalendar: (shownCalendar) => shownStates.push(shownCalendar.entries[0]?.state ?? ""),
		onFailed: () => shownStates.push("failed"),
	})

	// the calendar is read at once, and the running Scan's status at the Topic page's rate
	await settle()
	expect(shownStates).toEqual(["running"])
	await advancePolls({ pollMs: STATUS_FIRST_POLL_MS.scan, pollCount: 2 })
	expect(statusReadCount).toBe(2)

	// once the Scan finishes, the calendar is read again long before a minute passes, and the status reads stop
	isRunning = false
	scanCalendar = toScanCalendar("succeeded")
	await advancePolls({ pollMs: STATUS_FIRST_POLL_MS.scan, pollCount: 1 })
	expect(shownStates).toEqual(["running", "succeeded"])
	await advancePolls({ pollMs: STATUS_FIRST_POLL_MS.scan, pollCount: 3 })
	expect(statusReadCount).toBe(3)

	// the stop ends the minute's read
	poll.stop()
	await advancePolls({ pollMs: 60_000, pollCount: 2 })
	expect(shownStates).toEqual(["running", "succeeded"])
})
