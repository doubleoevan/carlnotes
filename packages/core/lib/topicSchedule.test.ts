// schedule field tests: the time zone line shows only if the schedule's time zone is not the device's, and monthly is
// offered
import { expect, test } from "bun:test"
import { FREQUENCY_OPTIONS, toScheduleTimeZoneLine, WEEK_OF_MONTH_OPTIONS } from "./topicSchedule"

test("the zone line names the schedule's zone and offers the device's, and two zones of one name show no line", () => {
	// a UTC Topic opened in Los Angeles
	expect(toScheduleTimeZoneLine({ scheduledTimeZone: "UTC", deviceTimeZone: "America/Los_Angeles" })).toEqual({
		text: "Times are in UTC.",
		buttonLabel: "Use Pacific Time",
	})

	// the same time zone, and two time zones that both read as Eastern Time
	expect(
		toScheduleTimeZoneLine({ scheduledTimeZone: "America/Los_Angeles", deviceTimeZone: "America/Los_Angeles" }),
	).toBeNull()
	expect(
		toScheduleTimeZoneLine({ scheduledTimeZone: "America/Detroit", deviceTimeZone: "America/New_York" }),
	).toBeNull()
})

test("monthly leads the frequencies, and the weeks run from first to last", () => {
	expect(FREQUENCY_OPTIONS).toEqual(["monthly", "biweekly", "weekly", "weekdays", "daily"])
	expect(WEEK_OF_MONTH_OPTIONS.map(({ label }) => label)).toEqual(["First", "Second", "Third", "Fourth", "Last"])
})
