// the Scan Calendar's read of a range: once the range shows, every minute while the app is focused and online, and once
// more as soon as a running Scan or Inspection on it stops running, through a shared status read
import { fetchRunningCalendarEntries, fetchScanCalendar } from "@carlnotes/client/scanCalendarClient"
import type { CalendarStatusEntry, ScanCalendarEntry, ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import { STATUS_FIRST_POLL_MS } from "@carlnotes/contracts/statusReads"
import { DAY_MS, MINUTE_MS } from "@carlnotes/contracts/time"
import { useCallback, useEffect, useRef, useState } from "react"
import { startActivePoll } from "../lib/activePoll"
import { isFocusedAndOnline, subscribeToFocusAndOnline } from "../lib/focusAndOnline"

// how often the calendar is read
const SCAN_CALENDAR_POLL_MS = MINUTE_MS

// how long a running entry's status is read before its poll stops: a day, past which the minute's read still updates it
const RUNNING_STATUS_POLL_LIMIT_MS = DAY_MS

// Keep a single deadline per run even when the minute read returns it again.
type RunningEntry = CalendarStatusEntry & { id: string; deadlineMs: number }
const entryKey = ({ topicId, kind }: CalendarStatusEntry): string => `${kind}:${topicId}`

// the calendar's read, the read of a running entry's status, and what each read feeds
type StartScanCalendarPollOptions = {
	readScanCalendar: (signal: AbortSignal) => Promise<ScanCalendarResponse | null>
	readRunningEntries: typeof fetchRunningCalendarEntries
	onScanCalendar: (scanCalendar: ScanCalendarResponse) => void
	onFailed: () => void
}

// the range and whether it lists followed Topics, and whether the reads may run, which a covered screen turns off
type UseScanCalendarOptions = { from: string; to: string; isFollowedShown: boolean; isEnabled?: boolean }

// the calendar the range shows, null before its first read, whether that read is still loading or failed, and a read
// now, for a write or a conflict
type ScanCalendarState = {
	scanCalendar: ScanCalendarResponse | null
	isLoading: boolean
	isFailed: boolean
	reload: () => Promise<void>
}

/**
 * Returns a range's calendar, read once the range shows, every minute while the app is focused and online, and again
 * once a running entry stops running. A range already shown keeps its calendar while a new range loads.
 */
export function useScanCalendar({
	from,
	to,
	isFollowedShown,
	isEnabled = true,
}: UseScanCalendarOptions): ScanCalendarState {
	// the calendar shown with the range it was read for, the range whose read failed, and the poll's read now
	const queryKey = `${from}|${to}|${isFollowedShown}`
	const [shownCalendar, setShownCalendar] = useState<{ queryKey: string; scanCalendar: ScanCalendarResponse } | null>(
		null,
	)
	const [failedQueryKey, setFailedQueryKey] = useState<string | null>(null)
	const reloadRef = useRef<() => Promise<void>>(async () => {})

	// poll the range while the screen shows it
	useEffect(() => {
		if (!isEnabled) {
			return
		}
		const poll = startScanCalendarPoll({
			readScanCalendar: (signal) =>
				fetchScanCalendar({ from, to, followed: isFollowedShown ? "true" : undefined }, signal),
			readRunningEntries: fetchRunningCalendarEntries,
			onScanCalendar: (scanCalendar) => setShownCalendar({ queryKey, scanCalendar }),
			onFailed: () => setFailedQueryKey(queryKey),
		})
		reloadRef.current = poll.reload
		return poll.stop
	}, [from, to, isFollowedShown, isEnabled, queryKey])

	// a read now keeps its identity across renders
	const reload = useCallback(() => reloadRef.current(), [])
	const isRangeShown = shownCalendar?.queryKey === queryKey
	return {
		scanCalendar: shownCalendar?.scanCalendar ?? null,
		isLoading: !isRangeShown && failedQueryKey !== queryKey,
		isFailed: !isRangeShown && failedQueryKey === queryKey,
		reload,
	}
}

/**
 * Reads the calendar at once and every minute while the app is focused and online, and checks the running entries
 * together at the shortest active interval. Reload once if one or more finish. Returns the read now and
 * the stop, which also aborts the read in progress and drops its result.
 */
export function startScanCalendarPoll({
	readScanCalendar,
	readRunningEntries,
	onScanCalendar,
	onFailed,
}: StartScanCalendarPollOptions): { reload: () => Promise<void>; stop: () => void } {
	// Abort the calendar and any status pages together when the screen closes.
	const abortController = new AbortController()
	const statusPoll = createCalendarStatusPoll(readRunningEntries, reload, abortController.signal)

	// read the calendar, then poll the status of each entry that runs. a reload asked for during a read shares it
	let readInProgress: Promise<void> | null = null
	function reload(): Promise<void> {
		readInProgress ??= readAndSync().finally(() => {
			readInProgress = null
		})
		return readInProgress
	}
	async function readAndSync(): Promise<void> {
		// a read the stop aborted feeds nothing
		const scanCalendar = await readScanCalendar(abortController.signal)
		if (abortController.signal.aborted) {
			return
		}

		// a failed read keeps the calendar already shown
		if (!scanCalendar) {
			onFailed()
			return
		}
		onScanCalendar(scanCalendar)
		statusPoll.sync(scanCalendar.entries)
	}

	// the minute's read, from the start
	const stopPoll = startActivePoll({
		reload,
		toPollMs: () => SCAN_CALENDAR_POLL_MS,
		isActive: isFocusedAndOnline,
		subscribe: subscribeToFocusAndOnline,
		isReloadingAtStart: true,
	})
	return {
		reload,
		stop: () => {
			// abort the read, and stop the minute's read and every status poll
			abortController.abort()
			stopPoll()
			statusPoll.stop()
		},
	}
}

// Keep one timer for the visible range, regardless of how many Scans and Inspections run.
function createCalendarStatusPoll(
	readRunningEntries: typeof fetchRunningCalendarEntries,
	reload: () => Promise<void>,
	signal: AbortSignal,
): { sync: (entries: ScanCalendarEntry[]) => void; stop: () => void } {
	let runningEntries = new Map<string, RunningEntry>()
	let stopTimer: (() => void) | undefined
	let intervalMs: number | undefined
	// Unsubscribe before changing the polling interval or closing the range.
	function stop(): void {
		stopTimer?.()
		stopTimer = undefined
		intervalMs = undefined
	}

	// Ignore expired runs until the calendar reports a new run for that Topic.
	const activeEntries = (): RunningEntry[] =>
		[...runningEntries.values()].filter((entry) => entry.deadlineMs > Date.now())
	async function checkRunning(): Promise<void> {
		const entriesToCheck = activeEntries()
		if (!entriesToCheck.length) {
			stop()
			return
		}
		// Omit the local deadlines and run IDs from the request.
		const entries = entriesToCheck.map(({ topicId, kind }) => ({ topicId, kind }))
		const remainingEntries = await readRunningEntries(entries, signal)
		if (signal.aborted) {
			return
		}

		// Let the next minute read recover a failed batch. Exclude runs replaced during the read.
		if (!remainingEntries) {
			stop()
			return
		}
		// Reload once for all completed entries.
		const runningKeys = new Set(remainingEntries.map(entryKey))
		const hasFinishedEntry = entriesToCheck.some(
			(entry) => runningEntries.get(entryKey(entry)) === entry && !runningKeys.has(entryKey(entry)),
		)
		if (hasFinishedEntry) {
			await reload()
		}
	}

	// Carry each deadline forward when the minute read replaces the range.
	function sync(entries: ScanCalendarEntry[]): void {
		const nextRunningEntries = new Map<string, RunningEntry>()
		for (const { id, kind, state, topicId } of entries) {
			if (state !== "running") {
				continue
			}
			// Preserve identity so a late reply cannot close a replacement run.
			const key = entryKey({ kind, topicId })
			const previous = runningEntries.get(key)
			nextRunningEntries.set(
				key,
				previous?.id === id ? previous : { id, topicId, kind, deadlineMs: Date.now() + RUNNING_STATUS_POLL_LIMIT_MS },
			)
		}
		runningEntries = nextRunningEntries

		// Change the poll rate only when the fastest kind changes.
		const entriesToCheck = activeEntries()
		const pollDelayMs = entriesToCheck.some((entry) => entry.kind === "scan")
			? STATUS_FIRST_POLL_MS.scan
			: STATUS_FIRST_POLL_MS.inspection
		if (!entriesToCheck.length) {
			stop()
			return
		}
		// Leave a pending tick in place when the interval stays the same.
		if (intervalMs === pollDelayMs) {
			return
		}
		stop()
		intervalMs = pollDelayMs
		// Resume immediately on foreground or reconnection.
		stopTimer = startActivePoll({
			reload: checkRunning,
			toPollMs: () => pollDelayMs,
			isActive: isFocusedAndOnline,
			subscribe: subscribeToFocusAndOnline,
		})
	}
	return { sync, stop }
}
