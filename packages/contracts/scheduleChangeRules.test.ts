// Schedule Change rule tests: the drop rules of a move of one slot, and the schedule a move of them all saves
import { describe, expect, test } from "bun:test"
import { inLosAngeles, LOS_ANGELES, toTestScanSchedule } from "./scanCalendarTestFixtures"
import { type ScanSchedule, toScheduledSlots } from "./scanSchedule"
import { canMoveAllScheduledSlots, toMovedSchedule, toScheduleChangeRefusal } from "./scheduleChangeRules"
import { toWeekOfMonth } from "./scheduleDates"
import { toInstantFromLocalTime } from "./time"

// a daily schedule at 9:00 AM in Los Angeles, saved long before December 2026
const DAILY = toTestScanSchedule()

describe("drop rules", () => {
	// Wednesday December 9, 2026 at 8:00 AM in Los Angeles
	const now = inLosAngeles(12, 9, 8)

	// why a move of the slot on a date to an instant is refused, or null
	function toTestScheduleChangeRefusal(
		schedule: ScanSchedule,
		scheduledSlotDate: string,
		movedTo: Date,
		isMoveAll = false,
	): string | null {
		const [year = 0, month = 0, day = 0] = scheduledSlotDate.split("-").map(Number)
		const scheduledAt = toInstantFromLocalTime({ year, month, day, hour: 9, minute: 0 }, LOS_ANGELES)
		return toScheduleChangeRefusal({
			schedule,
			scheduleChanges: [],
			scheduledSlot: { scheduledSlotDate, scheduledAt },
			movedTo,
			now,
			isMoveAll,
		})
	}

	test("a daily Scan moves to a new time that day and not to another day", () => {
		expect(toTestScheduleChangeRefusal(DAILY, "2026-12-11", inLosAngeles(12, 11, 14))).toBeNull()
		expect(toTestScheduleChangeRefusal(DAILY, "2026-12-11", inLosAngeles(12, 12, 9))).toBe("otherDay")
	})

	test("a weekdays Scan moves to a free day of its week and not onto another weekday's Scan", () => {
		const weekdays: ScanSchedule = { ...DAILY, frequency: "weekdays" }
		expect(toTestScheduleChangeRefusal(weekdays, "2026-12-15", inLosAngeles(12, 16, 9))).toBe("takenDay")
		expect(toTestScheduleChangeRefusal(weekdays, "2026-12-11", inLosAngeles(12, 12, 10))).toBeNull()
		expect(toTestScheduleChangeRefusal(weekdays, "2026-12-11", inLosAngeles(12, 13, 10))).toBe("otherWeek")
	})

	test("the weekend drop of a weekdays Scan can only move that one", () => {
		const weekdays: ScanSchedule = { ...DAILY, frequency: "weekdays" }
		expect(canMoveAllScheduledSlots(weekdays, { scheduledSlotDate: "2026-12-11" }, inLosAngeles(12, 12, 10))).toBe(
			false,
		)
		expect(canMoveAllScheduledSlots(weekdays, { scheduledSlotDate: "2026-12-11" }, inLosAngeles(12, 11, 14))).toBe(true)
		expect(canMoveAllScheduledSlots(DAILY, { scheduledSlotDate: "2026-12-11" }, inLosAngeles(12, 11, 14))).toBe(true)
	})

	test("a weekly Scan stays in its Sunday to Saturday week", () => {
		const weekly: ScanSchedule = { ...DAILY, frequency: "weekly" }
		expect(toTestScheduleChangeRefusal(weekly, "2026-12-14", inLosAngeles(12, 17, 16))).toBeNull()
		expect(toTestScheduleChangeRefusal(weekly, "2026-12-14", inLosAngeles(12, 21, 9))).toBe("otherWeek")
	})

	test("a monthly Scan stays in its month", () => {
		const monthly: ScanSchedule = {
			...DAILY,
			frequency: "monthly",
			scheduledDayOfWeek: "wednesday",
			scheduledWeekOfMonth: "second",
		}
		expect(toTestScheduleChangeRefusal(monthly, "2026-12-09", inLosAngeles(12, 30, 9))).toBeNull()
		expect(toTestScheduleChangeRefusal(monthly, "2026-12-09", inLosAngeles(1, 4, 9, 0, 2027))).toBe("otherMonth")
	})

	test("one slot never moves into the past, them all may, and nothing moves off the quarter hour", () => {
		expect(toTestScheduleChangeRefusal(DAILY, "2026-12-09", inLosAngeles(12, 9, 7))).toBe("past")
		expect(toTestScheduleChangeRefusal(DAILY, "2026-12-09", inLosAngeles(12, 9, 7), true)).toBeNull()
		expect(toTestScheduleChangeRefusal(DAILY, "2026-12-11", inLosAngeles(12, 11, 10, 7))).toBe("offQuarterHour")
		expect(toTestScheduleChangeRefusal(DAILY, "2026-12-11", inLosAngeles(12, 11, 10, 15))).toBeNull()
	})
})

describe("a move of them all", () => {
	test("each day of a month maps to its week, with the 29th to the 31st as the last", () => {
		// the week of each day from the 1st to the 31st
		const weeks = Array.from({ length: 31 }, (_, i) => toWeekOfMonth(i + 1))
		expect(weeks.slice(0, 7).every((week) => week === "first")).toBe(true)
		expect(weeks.slice(7, 14).every((week) => week === "second")).toBe(true)
		expect(weeks.slice(14, 21).every((week) => week === "third")).toBe(true)

		// the 22nd to the 28th, and the 29th to the 31st
		expect(weeks.slice(21, 28).every((week) => week === "fourth")).toBe(true)
		expect(weeks.slice(28).every((week) => week === "last")).toBe(true)
	})

	test("a monthly drop on December 30, 2026 saves the last Wednesday, and January's slot is the 27th", () => {
		const monthly: ScanSchedule = {
			...DAILY,
			frequency: "monthly",
			scheduledDayOfWeek: "wednesday",
			scheduledWeekOfMonth: "second",
		}
		const moved = toMovedSchedule({ schedule: monthly, movedTo: inLosAngeles(12, 30, 9), timeZone: LOS_ANGELES })
		expect(moved).toEqual({
			scheduledTime: "09:00",
			scheduledDayOfWeek: "wednesday",
			scheduledWeekOfMonth: "last",
			scheduledTimeZone: LOS_ANGELES,
			scheduledWeekStart: null,
		})
		const januaryScheduledSlots = toScheduledSlots({
			schedule: { ...monthly, ...moved },
			scheduleChanges: [],
			from: inLosAngeles(1, 1, 0, 0, 2027),
			to: inLosAngeles(2, 1, 0, 0, 2027),
		})
		expect(januaryScheduledSlots.map((slot) => slot.scheduledSlotDate)).toEqual(["2027-01-27"])

		// the 23rd is the fourth Wednesday
		expect(
			toMovedSchedule({ schedule: monthly, movedTo: inLosAngeles(12, 23, 9), timeZone: LOS_ANGELES })
				.scheduledWeekOfMonth,
		).toBe("fourth")
	})

	test("a weekly drop takes the day and the time, and a daily drop the time in the device's zone", () => {
		const weekly: ScanSchedule = { ...DAILY, frequency: "weekly" }
		expect(toMovedSchedule({ schedule: weekly, movedTo: inLosAngeles(12, 17, 16), timeZone: LOS_ANGELES })).toEqual({
			scheduledTime: "16:00",
			scheduledDayOfWeek: "thursday",
			scheduledWeekOfMonth: "first",
			scheduledTimeZone: LOS_ANGELES,
			scheduledWeekStart: null,
		})
		const utcDaily: ScanSchedule = { ...DAILY, scheduledTimeZone: "UTC" }
		expect(toMovedSchedule({ schedule: utcDaily, movedTo: inLosAngeles(12, 11, 14), timeZone: LOS_ANGELES })).toEqual({
			scheduledTime: "14:00",
			scheduledDayOfWeek: "monday",
			scheduledWeekOfMonth: "first",
			scheduledTimeZone: LOS_ANGELES,
			scheduledWeekStart: null,
		})
	})
})
