// scan calendar contract tests for the Schedule Change requests, the refusal reasons, and an entry

import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test"
import {
	type ScanCalendarEntry,
	scanCalendarEntry,
	scheduleChangePayload,
	scheduleChangeRefusalReasons,
	topicSchedulePayload,
	undoScheduleChangePayload,
} from "./scanCalendar"
import { scheduleChangeRefusals } from "./scheduleChangeRules"

// the clock two days before the fixtures' slot, because a Schedule Change names a slot within a year of now, and the
// real clock goes back after the tests
beforeAll(() => {
	setSystemTime(new Date("2026-12-09T18:00:00Z"))
})
afterAll(() => {
	setSystemTime()
})

// a move names its new instant, a skip names none, and a move of them all names the time zone it was dropped in
test("a schedule change names what its kind needs", () => {
	const slot = { scheduledSlotDate: "2026-12-11", scheduleVersion: 3 }
	const movedTo = "2026-12-11T22:00:00.000Z"
	expect(scheduleChangePayload.safeParse({ ...slot, kind: "move", movedTo }).success).toBe(true)
	expect(scheduleChangePayload.safeParse({ ...slot, kind: "move" }).success).toBe(false)
	expect(scheduleChangePayload.safeParse({ ...slot, kind: "skip" }).success).toBe(true)
	expect(scheduleChangePayload.safeParse({ ...slot, kind: "moveAll", movedTo }).success).toBe(false)

	// a move of them all also names its time zone
	const moveAll = { ...slot, kind: "moveAll", movedTo, timeZone: "America/Los_Angeles" }
	expect(scheduleChangePayload.safeParse(moveAll).success).toBe(true)

	// a slot's date is a date alone, and a version is never negative
	expect(
		scheduleChangePayload.safeParse({ ...slot, kind: "skip", scheduledSlotDate: "2026-12-11T09:00" }).success,
	).toBe(false)
	expect(undoScheduleChangePayload.safeParse({ scheduleVersion: -1 }).success).toBe(false)
})

// the schedule card's fields save with the time zone and the version they read, and a time zone that is not IANA is
// rejected
test("the popup's schedule names its zone and version", () => {
	const schedule = {
		frequency: "monthly",
		scheduledTime: "09:00",
		scheduledDayOfWeek: "wednesday",
		scheduledWeekOfMonth: "second",
		scheduledTimeZone: "America/Los_Angeles",
		scheduleVersion: 2,
	}
	expect(topicSchedulePayload.safeParse(schedule).success).toBe(true)
	expect(topicSchedulePayload.safeParse({ ...schedule, scheduleVersion: undefined }).success).toBe(false)
	expect(topicSchedulePayload.safeParse({ ...schedule, scheduledTimeZone: "Pacific" }).success).toBe(false)
})

// every refusal the schedule rules give is one the api may return
test("the refusal reasons hold every schedule rule's refusal", () => {
	expect(scheduleChangeRefusalReasons).toEqual([...scheduleChangeRefusals, "running", "noScheduledSlot"])
})

// a skipped slot names its change and who made it
test("a skipped entry names its change", () => {
	const entry: ScanCalendarEntry = {
		id: "topic-1:2026-12-11",
		topicId: "topic-1",
		kind: "scan",
		state: "skipped",
		startsAt: "2026-12-11T17:00:00.000Z",
		scanId: null,
		scheduledSlotDate: "2026-12-11",
		scheduleChange: {
			id: "change-1",
			kind: "skip",
			username: "maria",
			author: { userId: "user-maria", username: "maria", avatarSource: null, avatarVersion: null },
		},
	}
	expect(scanCalendarEntry.parse(entry)).toEqual(entry)
})
