// the schedule, the calendar Topic and the Los Angeles local time that the scan calendar's tests and stories build on
import type { ScanCalendarTopic } from "./scanCalendar"
import type { ScanSchedule } from "./scanSchedule"
import { toInstantFromLocalTime } from "./time"

// the time zone most schedule tests read in
export const LOS_ANGELES = "America/Los_Angeles"

/**
 * Returns a local time in Los Angeles as an instant.
 */
export function inLosAngeles(month: number, day: number, hour: number, minute = 0, year = 2026): Date {
	return toInstantFromLocalTime({ year, month, day, hour, minute }, LOS_ANGELES)
}

/**
 * Returns a daily schedule at 9:00 AM in Los Angeles, saved long before December 2026, with the fields a test names.
 */
export function toTestScanSchedule(overrides: Partial<ScanSchedule> = {}): ScanSchedule {
	return {
		frequency: "daily",
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "monday",
		scheduledWeekOfMonth: "first",
		scheduledTimeZone: "America/Los_Angeles",
		scheduledWeekStart: null,
		scheduleSetAt: new Date("2026-01-01T00:00:00Z"),
		...overrides,
	}
}

/**
 * Returns the user's daily Topic in Los Angeles as the calendar read returns it, with the fields a test names.
 */
export function toTestScanCalendarTopic(overrides: Partial<ScanCalendarTopic> = {}): ScanCalendarTopic {
	return {
		id: "topic-1",
		name: "AI News",
		inspectionKind: null,
		image: null,
		viewerCount: 0,
		subscriberCount: 0,
		latestPodcastEpisode: null,
		frequency: "daily",
		scheduledTime: "09:00",
		scheduledDayOfWeek: "monday",
		scheduledWeekOfMonth: "first",
		scheduledTimeZone: "America/Los_Angeles",
		scheduledWeekStart: null,
		scheduledFrequency: null,
		slotFrequency: "daily",
		canScheduleWeekly: false,
		canStartOnPush: false,
		scheduleVersion: 3,
		isSchedulePaused: false,
		canEdit: true,
		nextStartsAt: null,
		nextEntry: null,
		...overrides,
	}
}
