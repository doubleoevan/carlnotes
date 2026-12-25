// schedule rule tests: the slots of each frequency in the Topic's time zone, the slot the sweep starts, and a biweekly
// schedule's slots, save, drop and move of them all
import { describe, expect, test } from "bun:test"
import { inLosAngeles, LOS_ANGELES, toTestScanSchedule } from "./scanCalendarTestFixtures"
import {
	type ScanSchedule,
	type ScheduledSlotChange,
	toCurrentScheduledSlot,
	toScanSchedule,
	toScheduledSlots,
} from "./scanSchedule"
import { toMovedSchedule, toScheduleChangeRefusal } from "./scheduleChangeRules"
import { toFirstScheduledWeekStart, toSavedWeekStart } from "./scheduleSaves"

// a daily schedule at 9:00 AM in Los Angeles, saved long before December 2026
const DAILY = toTestScanSchedule()

// the slot the sweep starts for a schedule at a moment, by its date, or null
function toCurrentDate(
	schedule: ScanSchedule,
	now: Date,
	recordedScheduledSlotAts: Date[] = [],
	scheduleChanges: ScheduledSlotChange[] = [],
): string | null {
	return toCurrentScheduledSlot({ schedule, scheduleChanges, recordedScheduledSlotAts, now })?.scheduledSlotDate ?? null
}

test("an inspection Topic's week comes from its repository and a scan Topic's from the Topic", () => {
	const topic = { ...DAILY, frequency: "monthly", scheduledWeekOfMonth: "second" } as const
	expect(toScanSchedule(topic).scheduledWeekOfMonth).toBe("second")
	expect(toScanSchedule(topic, null).scheduledWeekOfMonth).toBe("second")
	expect(toScanSchedule(topic, { scheduledWeekOfMonth: "last" }).scheduledWeekOfMonth).toBe("last")
})

describe("slots", () => {
	test("a daily slot keeps 9:00 AM in Los Angeles across daylight saving", () => {
		// March 13 and 14, 2027 read 17:00 and 16:00 UTC, and November 6 and 7, 2027 read 16:00 and 17:00 UTC
		const toScheduledSlotTimes = (from: Date, to: Date): string[] =>
			toScheduledSlots({ schedule: DAILY, scheduleChanges: [], from, to }).map((slot) => slot.startsAt.toISOString())
		expect(toScheduledSlotTimes(new Date("2027-03-13T00:00:00Z"), new Date("2027-03-15T00:00:00Z"))).toEqual([
			"2027-03-13T17:00:00.000Z",
			"2027-03-14T16:00:00.000Z",
		])
		expect(toScheduledSlotTimes(new Date("2027-11-06T00:00:00Z"), new Date("2027-11-08T00:00:00Z"))).toEqual([
			"2027-11-06T16:00:00.000Z",
			"2027-11-07T17:00:00.000Z",
		])
	})

	test("a time the clocks skip or repeat gives one slot that day", () => {
		// 02:30 on March 14 reads 3:30 AM, and 01:30 on November 7 is the first 1:30 AM
		const toDayScheduledSlots = (scheduledTime: string, from: string, to: string): string[] =>
			toScheduledSlots({
				schedule: { ...DAILY, scheduledTime },
				scheduleChanges: [],
				from: new Date(from),
				to: new Date(to),
			}).map((slot) => slot.startsAt.toISOString())
		expect(toDayScheduledSlots("02:30", "2027-03-14T08:00:00Z", "2027-03-15T08:00:00Z")).toEqual([
			"2027-03-14T10:30:00.000Z",
		])
		expect(toDayScheduledSlots("01:30", "2027-11-07T07:00:00Z", "2027-11-08T08:00:00Z")).toEqual([
			"2027-11-07T08:30:00.000Z",
		])
	})

	test("a monthly slot falls on the second, the fourth or the last Wednesday", () => {
		// December 2026's Wednesdays are the 2nd, 9th, 16th, 23rd and 30th
		const toDecemberDates = (scheduledWeekOfMonth: ScanSchedule["scheduledWeekOfMonth"]): string[] =>
			toScheduledSlots({
				schedule: { ...DAILY, frequency: "monthly", scheduledDayOfWeek: "wednesday", scheduledWeekOfMonth },
				scheduleChanges: [],
				from: inLosAngeles(12, 1, 0),
				to: inLosAngeles(1, 1, 0, 0, 2027),
			}).map((slot) => slot.scheduledSlotDate)
		expect(toDecemberDates("second")).toEqual(["2026-12-09"])
		expect(toDecemberDates("fourth")).toEqual(["2026-12-23"])
		expect(toDecemberDates("last")).toEqual(["2026-12-30"])
	})

	test("a moved slot starts at its new time and a skipped one is kept and marked", () => {
		// Friday December 11 moves to 2:00 PM and Saturday the 12th is skipped
		const scheduleChanges: ScheduledSlotChange[] = [
			{ kind: "move", scheduledSlotDate: "2026-12-11", movedTo: inLosAngeles(12, 11, 14) },
			{ kind: "skip", scheduledSlotDate: "2026-12-12", movedTo: null },
		]
		const slots = toScheduledSlots({
			schedule: DAILY,
			scheduleChanges,
			from: inLosAngeles(12, 11, 0),
			to: inLosAngeles(12, 13, 0),
		})
		expect(
			slots.map(({ scheduledSlotDate, isMoved, isSkipped }) => ({ scheduledSlotDate, isMoved, isSkipped })),
		).toEqual([
			{ scheduledSlotDate: "2026-12-11", isMoved: true, isSkipped: false },
			{ scheduledSlotDate: "2026-12-12", isMoved: false, isSkipped: true },
		])
		expect(slots[0]?.startsAt).toEqual(inLosAngeles(12, 11, 14))
	})
})

describe("the slot the sweep starts", () => {
	test("a daily slot is owed from 9:00 AM until the day ends, once", () => {
		// before the slot, at it, after a scheduled Scan recorded it, and on the next day
		expect(toCurrentDate(DAILY, inLosAngeles(12, 11, 8, 59))).toBeNull()
		expect(toCurrentDate(DAILY, inLosAngeles(12, 11, 9))).toBe("2026-12-11")
		expect(toCurrentDate(DAILY, inLosAngeles(12, 11, 23, 45), [inLosAngeles(12, 11, 9)])).toBeNull()
		expect(toCurrentDate(DAILY, inLosAngeles(12, 12, 9), [inLosAngeles(12, 11, 9)])).toBe("2026-12-12")
	})

	test("a manual Scan or a first Scan spends no slot", () => {
		// both record no slot, so the 9:00 AM slot is due whatever ran at 8:50 AM
		expect(toCurrentDate(DAILY, inLosAngeles(12, 11, 9), [])).toBe("2026-12-11")
	})

	test("weekdays are judged in the Topic's zone, not in UTC", () => {
		// Friday 6:00 PM in Los Angeles is Saturday in UTC, and Sunday 6:00 PM is Monday in UTC
		const weekdays: ScanSchedule = { ...DAILY, frequency: "weekdays", scheduledTime: "18:00" }
		expect(toCurrentDate(weekdays, inLosAngeles(12, 11, 18))).toBe("2026-12-11")
		expect(toCurrentDate(weekdays, inLosAngeles(12, 13, 18))).toBeNull()
	})

	test("a weekly slot spent on Monday holds the week, and the next Monday is owed", () => {
		const weekly: ScanSchedule = { ...DAILY, frequency: "weekly" }
		const mondayScheduledSlot = inLosAngeles(12, 7, 9)
		expect(toCurrentDate(weekly, inLosAngeles(12, 12, 9), [mondayScheduledSlot])).toBeNull()
		expect(toCurrentDate(weekly, inLosAngeles(12, 14, 9), [mondayScheduledSlot])).toBe("2026-12-14")
	})

	test("a slot that outlasts its period starts nothing, and today's slot is owed", () => {
		// yesterday's 9:00 AM slot started nothing all day
		expect(toCurrentDate(DAILY, inLosAngeles(12, 12, 0, 30))).toBeNull()
		expect(toCurrentDate(DAILY, inLosAngeles(12, 12, 9))).toBe("2026-12-12")
	})

	test("a schedule saved after today's slot waits for tomorrow", () => {
		// 16:00 saved to 09:00 at 3:00 PM
		const savedAtThree: ScanSchedule = { ...DAILY, scheduleSetAt: inLosAngeles(12, 11, 15) }
		expect(toCurrentDate(savedAtThree, inLosAngeles(12, 11, 15, 15))).toBeNull()
		expect(toCurrentDate(savedAtThree, inLosAngeles(12, 12, 9))).toBe("2026-12-12")
	})

	test("a save after today's slot was spent starts no second Scan today", () => {
		// 09:00 recorded, then 14:00 saved at 10:00 AM
		const savedAtTen: ScanSchedule = { ...DAILY, scheduledTime: "14:00", scheduleSetAt: inLosAngeles(12, 11, 10) }
		const spent = [inLosAngeles(12, 11, 9)]
		expect(toCurrentDate(savedAtTen, inLosAngeles(12, 11, 14), spent)).toBeNull()
		expect(toCurrentDate(savedAtTen, inLosAngeles(12, 12, 14), spent)).toBe("2026-12-12")
	})

	test("a moved slot starts at its new time alone, and a skipped one starts nothing", () => {
		// Friday moved to 2:00 PM, Saturday skipped
		const scheduleChanges: ScheduledSlotChange[] = [
			{ kind: "move", scheduledSlotDate: "2026-12-11", movedTo: inLosAngeles(12, 11, 14) },
			{ kind: "skip", scheduledSlotDate: "2026-12-12", movedTo: null },
		]
		expect(toCurrentDate(DAILY, inLosAngeles(12, 11, 9), [], scheduleChanges)).toBeNull()
		expect(toCurrentDate(DAILY, inLosAngeles(12, 11, 14), [], scheduleChanges)).toBe("2026-12-11")
		expect(toCurrentDate(DAILY, inLosAngeles(12, 12, 9), [], scheduleChanges)).toBeNull()
	})

	test("a weekdays slot moved past a later weekday starts once", () => {
		// Thursday's slot moves to Saturday, Friday's runs, then Thursday's runs on Saturday and records Thursday
		const weekdays: ScanSchedule = { ...DAILY, frequency: "weekdays" }
		const scheduleChanges: ScheduledSlotChange[] = [
			{ kind: "move", scheduledSlotDate: "2026-12-10", movedTo: inLosAngeles(12, 12, 9) },
		]
		const fridaySpent = [inLosAngeles(12, 11, 9)]
		expect(toCurrentDate(weekdays, inLosAngeles(12, 12, 9), fridaySpent, scheduleChanges)).toBe("2026-12-10")
		const bothSpent = [...fridaySpent, inLosAngeles(12, 10, 9)]
		expect(toCurrentDate(weekdays, inLosAngeles(12, 12, 9, 15), bothSpent, scheduleChanges)).toBeNull()
	})
})

describe("a biweekly schedule", () => {
	// Monday at 9:00 AM in UTC every other week from the week of Sunday December 13, 2026
	const BIWEEKLY: ScanSchedule = {
		...DAILY,
		frequency: "biweekly",
		scheduledTimeZone: "UTC",
		scheduledWeekStart: "2026-12-13",
	}
	const inUtc = (month: number, day: number, hour: number, year = 2026) =>
		new Date(Date.UTC(year, month - 1, day, hour))
	const toScheduledSlotDates = (schedule: ScanSchedule) =>
		toScheduledSlots({
			schedule,
			scheduleChanges: [],
			from: inUtc(12, 1, 0),
			to: inUtc(1, 20, 0, 2027),
		}).map((scheduledSlot) => scheduledSlot.scheduledSlotDate)

	test("runs every other week from its week start, and the sweep skips its off week", () => {
		expect(toScheduledSlotDates(BIWEEKLY)).toEqual(["2026-12-14", "2026-12-28", "2027-01-11"])
		// the December 14 Scan records its two weeks, so December 21 starts none
		const recordedScheduledSlotAts = [inUtc(12, 14, 9)]
		expect(toCurrentDate(BIWEEKLY, inUtc(12, 21, 9), recordedScheduledSlotAts)).toBeNull()
		expect(toCurrentDate(BIWEEKLY, inUtc(12, 28, 9), recordedScheduledSlotAts)).toBe("2026-12-28")
	})

	test("a save takes the week of its first slot, and a time-only save keeps its weeks", () => {
		// a Wednesday save in Los Angeles runs from next week, because this week's Monday has passed
		const fields = { scheduledTime: "09:00", scheduledDayOfWeek: "monday", scheduledTimeZone: LOS_ANGELES } as const
		expect(toFirstScheduledWeekStart({ ...fields, now: inLosAngeles(12, 9, 12) })).toBe("2026-12-13")
		expect(toFirstScheduledWeekStart({ ...fields, now: inLosAngeles(12, 7, 8) })).toBe("2026-12-06")

		// a new biweekly schedule runs from the week of its first slot
		const now = inLosAngeles(12, 15, 12)
		const daily = { ...DAILY, scheduledWeekStart: null }
		expect(toSavedWeekStart({ topic: daily, schedule: { ...fields, frequency: "biweekly" }, now })).toBe("2026-12-20")

		// a kept day keeps its weeks, a new day takes the week of its first slot, and another frequency stores none
		const kept = { ...fields, frequency: "biweekly", scheduledTime: "10:00" } as const
		expect(toSavedWeekStart({ topic: BIWEEKLY, schedule: kept, now })).toBe("2026-12-13")
		const thursday = { ...kept, scheduledDayOfWeek: "thursday" } as const
		expect(toSavedWeekStart({ topic: BIWEEKLY, schedule: thursday, now })).toBe("2026-12-13")
		expect(toSavedWeekStart({ topic: BIWEEKLY, schedule: { ...fields, frequency: "weekly" }, now })).toBeNull()
	})

	test("a drop stays in its own two weeks", () => {
		const scheduledSlot = { scheduledSlotDate: "2026-12-14", scheduledAt: inUtc(12, 14, 9) }
		const refusal = (movedTo: Date) =>
			toScheduleChangeRefusal({ schedule: BIWEEKLY, scheduleChanges: [], scheduledSlot, movedTo, now: inUtc(12, 1, 0) })
		expect(refusal(inUtc(12, 24, 9))).toBeNull()
		expect(refusal(inUtc(12, 28, 9))).toBe("otherTwoWeeks")
	})

	test("a move of them all takes the dropped day and its week", () => {
		const moved = toMovedSchedule({ schedule: BIWEEKLY, movedTo: inUtc(12, 24, 16), timeZone: "UTC" })
		expect(moved).toEqual({
			scheduledTime: "16:00",
			scheduledDayOfWeek: "thursday",
			scheduledWeekOfMonth: "first",
			scheduledTimeZone: "UTC",
			scheduledWeekStart: "2026-12-20",
		})
		expect(toScheduledSlotDates({ ...BIWEEKLY, ...moved }).filter((date) => date > "2026-12-24")[0]).toBe("2027-01-07")
	})
})
