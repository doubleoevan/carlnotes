// schedule save tests: a schedule still in UTC read on a device in its own time zone
import { describe, expect, test } from "bun:test"
import type { DayOfWeek, Frequency } from "./enums"
import { toDeviceTimeZoneSchedule } from "./scheduleSaves"

describe("a schedule still in UTC on a device", () => {
	// a winter day and a summer day in Los Angeles
	const winter = new Date("2026-12-09T12:00:00.000Z")
	const summer = new Date("2026-07-08T12:00:00.000Z")
	const toTestScheduleFields = (scheduledTime: string, scheduledTimeZone = "UTC") => ({
		scheduledTime,
		scheduledDayOfWeek: "monday" as DayOfWeek,
		scheduledTimeZone,
	})
	const read = (frequency: Frequency, scheduledTime: string, now = winter) =>
		toDeviceTimeZoneSchedule({
			schedule: toTestScheduleFields(scheduledTime),
			frequency,
			deviceTimeZone: "America/Los_Angeles",
			now,
		})

	test("reads the same instant on the device's clock, across daylight saving", () => {
		expect(read("daily", "17:00")).toEqual(toTestScheduleFields("09:00", "America/Los_Angeles"))
		expect(read("daily", "17:00", summer)).toEqual(toTestScheduleFields("10:00", "America/Los_Angeles"))
	})

	test("moves a weekly day with a time that crosses midnight", () => {
		expect(read("weekly", "02:00")).toEqual({
			scheduledTime: "18:00",
			scheduledDayOfWeek: "sunday",
			scheduledTimeZone: "America/Los_Angeles",
		})
	})

	test("keeps UTC for weekdays and monthly across midnight, its own zone, and a device in UTC", () => {
		expect(read("weekdays", "02:00")).toEqual(toTestScheduleFields("02:00"))
		expect(read("monthly", "02:00")).toEqual(toTestScheduleFields("02:00"))
		expect(read("biweekly", "02:00")).toEqual(toTestScheduleFields("02:00"))
		const ownZone = toTestScheduleFields("09:00", "America/New_York")
		expect(
			toDeviceTimeZoneSchedule({ schedule: ownZone, frequency: "daily", deviceTimeZone: "America/Los_Angeles" }),
		).toBe(ownZone)
		expect(
			toDeviceTimeZoneSchedule({ schedule: toTestScheduleFields("17:00"), frequency: "daily", deviceTimeZone: "UTC" }),
		).toEqual(toTestScheduleFields("17:00"))
	})
})
