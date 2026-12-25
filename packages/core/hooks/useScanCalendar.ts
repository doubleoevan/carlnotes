// the Scan Calendar's read of a range: once the range shows, every minute while the app is focused and online, and once
// more as soon as a running Scan or Inspection on it stops running, through the status reads the Topic pages poll
import { fetchScanCalendar } from "@carlnotes/client/scanCalendarClient"
import { fetchTopicInspectionStatus, fetchTopicScanStatus } from "@carlnotes/client/statusReadClient"
import type { ScanCalendarEntry, ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import { STATUS_FIRST_POLL_MS } from "@carlnotes/contracts/statusReads"
import { DAY_MS, MINUTE_MS } from "@carlnotes/contracts/time"
import { useCallback, useEffect, useRef, useState } from "react"
import { startActivePoll } from "../lib/activePoll"
import { isFocusedAndOnline, subscribeToFocusAndOnline } from "../lib/focusAndOnline"
import { startStatusPoll } from "../lib/statusPoll"

// how often the calendar is read
const SCAN_CALENDAR_POLL_MS = MINUTE_MS

// how long a running entry's status is read before its poll stops: a day, past which the minute's read still updates it
const RUNNING_STATUS_POLL_LIMIT_MS = DAY_MS

// whether a running entry still runs, null for a failed read
type RunningStatus = { isRunning: boolean } | null

// the calendar's read, the read of a running entry's status, and what each read feeds
type StartScanCalendarPollOptions = {
	readScanCalendar: (signal: AbortSignal) => Promise<ScanCalendarResponse | null>
	readRunningStatus: (entry: ScanCalendarEntry) => Promise<RunningStatus>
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
			readRunningStatus,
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
 * Reads the calendar at once and every minute while the app is focused and online, and reads each running entry's
 * status at its Topic page's rate, reading the calendar again once the entry stops running. Returns the read now and
 * the stop, which also aborts the read in progress and drops its result.
 */
export function startScanCalendarPoll({
	readScanCalendar,
	readRunningStatus,
	onScanCalendar,
	onFailed,
}: StartScanCalendarPollOptions): { reload: () => Promise<void>; stop: () => void } {
	// the stop aborts the read in progress, and each running entry has one status poll, by its kind and Topic
	const abortController = new AbortController()
	const statusPollStops = new Map<string, () => void>()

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
		syncStatusPolls(scanCalendar.entries)
	}

	// stop the polls of entries that no longer run, and start one for each entry that has begun
	function syncStatusPolls(entries: ScanCalendarEntry[]): void {
		const runningEntries = new Map(
			entries.filter(({ state }) => state === "running").map((entry) => [`${entry.kind}:${entry.topicId}`, entry]),
		)
		for (const [entryKey, stopStatusPoll] of statusPollStops) {
			if (!runningEntries.has(entryKey)) {
				stopStatusPoll()
				statusPollStops.delete(entryKey)
			}
		}

		// a status out of running reads the calendar again, which stops that entry's poll
		for (const [entryKey, entry] of runningEntries) {
			if (statusPollStops.has(entryKey)) {
				continue
			}
			const stopStatusPoll = startStatusPoll({
				readStatus: () => readRunningStatus(entry),
				isInProgress: (runningStatus) => runningStatus?.isRunning ?? false,
				readPage: reload,
				pollMs: STATUS_FIRST_POLL_MS[entry.kind],
				limitMs: RUNNING_STATUS_POLL_LIMIT_MS,
			})
			statusPollStops.set(entryKey, stopStatusPoll)
		}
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
			for (const stopStatusPoll of statusPollStops.values()) {
				stopStatusPoll()
			}
		},
	}
}

// whether a running Scan or Inspection still runs, through its Topic's status read
async function readRunningStatus(entry: ScanCalendarEntry): Promise<RunningStatus> {
	// a Scan's status is its Topic's latest Scan
	if (entry.kind === "scan") {
		const scanStatus = await fetchTopicScanStatus({ id: entry.topicId, isPublic: false })
		return scanStatus && { isRunning: scanStatus.scan?.status === "running" }
	}

	// an Inspection's status is its Topic's latest Inspection
	const inspectionStatus = await fetchTopicInspectionStatus({ id: entry.topicId, isPublic: false })
	return inspectionStatus && { isRunning: inspectionStatus.status === "running" }
}
