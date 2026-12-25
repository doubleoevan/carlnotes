import { fetchScanCalendarFeedUrl, sendResetScanCalendarFeed } from "@carlnotes/client/scanCalendarClient"
import { useEffect, useRef, useState } from "react"
import { SCAN_CALENDAR_FEED_COPY } from "../lib/scanCalendarCopy"

// the dialog's private url, read for one account, with its progress and its last message
type ScanCalendarFeedState = {
	userId: string | null
	feedUrl: string | null
	isLoading: boolean
	isResetting: boolean
	isConfirmingReset: boolean
	message: string | null
}

/** The calendar feed dialog's state and its actions. */
export type ScanCalendarFeed = ScanCalendarFeedState & {
	showMessage: (message: string) => void
	confirmReset: () => void
	cancelReset: () => void
	reset: () => Promise<void>
}

/**
 * Loads the account's calendar feed url, again for another account, and resets it once the user confirms.
 */
export function useScanCalendarFeed(userId: string | null): ScanCalendarFeed {
	// the state of this account, read again if the account changes
	const [state, setState] = useState<ScanCalendarFeedState>(() => toLoadingFeed(userId))
	const isResetting = useRef(false)
	useEffect(() => {
		// start from loading for this account
		const controller = new AbortController()
		setState(toLoadingFeed(userId))

		// read the url, and drop a read that settles after the dialog closes or the account changes
		void fetchScanCalendarFeedUrl(controller.signal)
			.catch(() => null)
			.then((feedUrl) => {
				if (!controller.signal.aborted) {
					setState({ ...toLoadingFeed(userId), feedUrl, isLoading: false })
				}
			})

		// a closed dialog or a new account drops the pending read
		return () => controller.abort()
	}, [userId])

	// send the confirmed reset once, and show the new url
	const reset = async (): Promise<void> => {
		if (isResetting.current || !state.isConfirmingReset) {
			return
		}

		// freeze the button while the reset is sent, for the account shown now
		const resetUserId = userId
		isResetting.current = true
		setState((current) => ({ ...current, isResetting: true, message: null }))
		const feedUrl = await sendResetScanCalendarFeed().catch(() => null)

		// the new url, or the earlier one and a failure line, for that account alone
		isResetting.current = false
		setState((current) => toResetFeedState(current, resetUserId, feedUrl))
	}

	// this account's state, with the confirmation's open and close
	const currentState = state.userId === userId ? state : toLoadingFeed(userId)
	return {
		...currentState,
		showMessage: (message) => setState((current) => ({ ...current, message })),
		confirmReset: () => setState((current) => ({ ...current, isConfirmingReset: true, message: null })),
		cancelReset: () => setState((current) => ({ ...current, isConfirmingReset: false })),
		reset,
	}
}

/**
 * Returns the dialog's state once a reset settles: the new url, or the earlier one and a failure line. A reset sent for
 * an account the dialog no longer shows changes nothing.
 */
export function toResetFeedState(
	current: ScanCalendarFeedState,
	resetUserId: string | null,
	feedUrl: string | null,
): ScanCalendarFeedState {
	if (current.userId !== resetUserId) {
		return current
	}
	return {
		...current,
		feedUrl: feedUrl ?? current.feedUrl,
		isResetting: false,
		isConfirmingReset: false,
		message: feedUrl ? SCAN_CALENDAR_FEED_COPY.resetDone : SCAN_CALENDAR_FEED_COPY.resetFailed,
	}
}

// an account's state before its url is read
function toLoadingFeed(userId: string | null): ScanCalendarFeedState {
	return { userId, feedUrl: null, isLoading: true, isResetting: false, isConfirmingReset: false, message: null }
}
