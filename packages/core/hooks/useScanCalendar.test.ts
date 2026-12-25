// calendar poll tests: a running Scan's status read at its Topic page's rate, a finished Scan's entry changing state
// without waiting for the minute's read, and the stop that ends every read
import { afterEach, expect, jest, test } from "bun:test"
import type { ScanCalendarEntry, ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import { STATUS_FIRST_POLL_MS } from "@carlnotes/contracts/statusReads"
import { focusManager } from "@tanstack/react-query"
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
		readRunningStatus: async () => {
			statusReadCount += 1
			return { isRunning }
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
