// calendar feed tests: a settled reset shows the new url or a failure line for its own account, and changes nothing
// after the account changes
import { expect, test } from "bun:test"
import { SCAN_CALENDAR_FEED_COPY } from "../lib/scanCalendarCopy"
import { toResetFeedState } from "./useScanCalendarFeed"

// an account's dialog with its url shown and a reset on its way
const RESETTING_FEED = {
	userId: "user-1",
	feedUrl: "https://carlnotes.com/api/calendar-feeds/old.ics",
	isLoading: false,
	isResetting: true,
	isConfirmingReset: true,
	message: null,
}

test("a reset shows the new url, and a failed one keeps the earlier url with a failure line", () => {
	// the new url replaces the earlier one
	const newUrl = "https://carlnotes.com/api/calendar-feeds/new.ics"
	expect(toResetFeedState(RESETTING_FEED, "user-1", newUrl)).toEqual({
		...RESETTING_FEED,
		feedUrl: newUrl,
		isResetting: false,
		isConfirmingReset: false,
		message: SCAN_CALENDAR_FEED_COPY.resetDone,
	})

	// a failed reset keeps it
	expect(toResetFeedState(RESETTING_FEED, "user-1", null)).toMatchObject({
		feedUrl: RESETTING_FEED.feedUrl,
		message: SCAN_CALENDAR_FEED_COPY.resetFailed,
	})
})

test("a reset that settles after the account changed leaves the new account's state", () => {
	const otherAccountFeed = { ...RESETTING_FEED, userId: "user-2", isResetting: false, isConfirmingReset: false }
	expect(toResetFeedState(otherAccountFeed, "user-1", "https://carlnotes.com/api/calendar-feeds/new.ics")).toBe(
		otherAccountFeed,
	)
})
