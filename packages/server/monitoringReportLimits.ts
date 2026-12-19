// the hourly limit on error reports. it keeps the window of each stage's one error, and the slot that each report of a
// process that is new on every run takes before it is sent
import { HOUR_MS } from "@carlnotes/contracts/time"

// how many reports of one stage's one error are sent in a window before the rest are skipped, how long the window is,
// and how many errors are tracked
export const ERROR_REPORTS_PER_WINDOW = 10
const ERROR_REPORT_WINDOW_MS = HOUR_MS
const ERROR_REPORT_KEY_LIMIT = 1000

// how many characters of an error's message name it, so one error with a long, varying message counts once
const ERROR_REPORT_MESSAGE_CHARS = 200

// when one stage's one error began its hour, and how many of its reports that hour sent and skipped
export type ErrorReportWindow = { startedAt: number; sentCount: number; skippedCount: number }

// the error report windows to decide from, this process's by default, the key of the error to report, and the time of
// the report in milliseconds, now by default
export type DecideErrorReportOptions = {
	errorReportWindowByKey?: Map<string, ErrorReportWindow>
	key: string
	nowMs?: number
}

// takes a report's slot in a store that outlives the process, by the report's key, and returns whether to send the
// report
export type TakeReportSlot = (reportKey: string) => Promise<boolean>

// a report's key, and the call that sends the report to Sentry
type SendReportOptions = { reportKey: string; send: () => void }

// the error report windows of this process, keyed by stage and message
const errorReportWindows = new Map<string, ErrorReportWindow>()

// the slot that each report of this process takes before it is sent, or null in a process that runs long enough for
// its own hourly counts to hold, and the reports still waiting on their slot
let takeReportSlot: TakeReportSlot | null = null
const waitingReports = new Set<Promise<void>>()

/**
 * Decides whether one error report is sent, with how many reports its key's previous hour skipped, and whether it is
 * the report that reaches the hour's limit.
 */
export function decideErrorReport({
	errorReportWindowByKey = errorReportWindows,
	key,
	nowMs = Date.now(),
}: DecideErrorReportOptions): {
	isSent: boolean
	skippedCount: number
	isLimitReached: boolean
} {
	// send a report inside an open hour up to the window's limit
	const errorReportWindow = errorReportWindowByKey.get(key)
	if (errorReportWindow && nowMs - errorReportWindow.startedAt < ERROR_REPORT_WINDOW_MS) {
		if (errorReportWindow.sentCount < ERROR_REPORTS_PER_WINDOW) {
			errorReportWindow.sentCount++
			const isLimitReached = errorReportWindow.sentCount === ERROR_REPORTS_PER_WINDOW
			return { isSent: true, skippedCount: 0, isLimitReached }
		}

		// skip and count a report past the limit
		errorReportWindow.skippedCount++
		return { isSent: false, skippedCount: 0, isLimitReached: false }
	}

	// open an hour with what the hour before skipped. drop the oldest window for a new error once the key limit is reached
	if (!errorReportWindow && errorReportWindowByKey.size >= ERROR_REPORT_KEY_LIMIT) {
		errorReportWindowByKey.delete(errorReportWindowByKey.keys().next().value as string)
	}
	errorReportWindowByKey.delete(key)
	errorReportWindowByKey.set(key, { startedAt: nowMs, sentCount: 1, skippedCount: 0 })
	return { isSent: true, skippedCount: errorReportWindow?.skippedCount ?? 0, isLimitReached: false }
}

/**
 * Returns the key that one stage's one error counts under, made of the stage and the start of the error's message.
 */
export function toErrorReportKey(stage: string, error: unknown): string {
	// key the error by its stage and the start of its message
	const errorMessage = error instanceof Error ? error.message : String(error)
	return `${stage}:${errorMessage.slice(0, ERROR_REPORT_MESSAGE_CHARS)}`
}

/**
 * Makes each report and threshold warning of this process take a slot before it is sent, or stops that with null.
 * A process that is new on every run sets it, because the hourly counts in its memory start from zero each time.
 */
export function limitReportsBySlot(nextTakeReportSlot: TakeReportSlot | null): void {
	takeReportSlot = nextTakeReportSlot
}

/**
 * Sends a report at once, or once it has taken its slot in a process that takes one. A report whose slot another
 * report holds is not sent, and a report whose slot could not be asked for is sent.
 */
export function sendReport({ reportKey, send }: SendReportOptions): void {
	// send at once in a process that takes no slot
	if (!takeReportSlot) {
		send()
		return
	}

	// ask for the slot, and keep the wait so a shutdown finishes it before it flushes
	const waitingReport: Promise<void> = takeReportSlot(reportKey)
		.catch(() => true)
		.then((isSlotTaken) => {
			// send the report that took the slot or could not ask for it
			if (isSlotTaken) {
				send()
			}
		})
		.finally(() => waitingReports.delete(waitingReport))
	waitingReports.add(waitingReport)
}

/**
 * Waits until each report that is still asking for its slot is sent or dropped.
 */
export async function finishWaitingReports(): Promise<void> {
	await Promise.allSettled(waitingReports)
}

/**
 * Forgets the window of each error that this process reported.
 */
export function clearErrorReportWindows(): void {
	errorReportWindows.clear()
}
