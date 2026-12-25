// time limit tests: work that settles first keeps its outcome, and work that outlasts the limit fails with the limit's
// error. and the jittered backoff wait, local time in a time zone across daylight saving, and a time zone's id in
// any case
import { expect, test } from "bun:test"
import {
	isDoneWithin,
	isTimeZone,
	toInstantFromLocalTime,
	toJitteredBackoffMs,
	toLocalDateTime,
	toTimeZoneDateInstant,
	toTimeZoneLabel,
	withTimeLimit,
} from "./time"

// the time zone every daylight saving test reads in
const LOS_ANGELES = "America/Los_Angeles"

// the wait doubles from the first wait, stops at the longest wait, and the jitter scales it from half to all of it
test("a jittered backoff doubles up to its longest wait and scales by half to all of it", () => {
	expect(toJitteredBackoffMs({ firstWaitMs: 1000, doublingCount: 2, random: () => 1 })).toBe(4000)
	expect(toJitteredBackoffMs({ firstWaitMs: 1000, doublingCount: 2, random: () => 0 })).toBe(2000)
	expect(toJitteredBackoffMs({ firstWaitMs: 1000, doublingCount: 9, maximumWaitMs: 30_000, random: () => 1 })).toBe(
		30_000,
	)
	expect(toJitteredBackoffMs({ firstWaitMs: 4000, doublingCount: 0, random: () => 0.5 })).toBe(3000)
})

// work that settles inside the limit returns its result or its own error
test("withTimeLimit returns work that settles before the limit", async () => {
	// a result and a rejection, each well inside the limit
	expect(
		await withTimeLimit({ work: Promise.resolve("done"), timeLimitMs: 1000, toError: () => new Error("too slow") }),
	).toBe("done")
	await expect(
		withTimeLimit({
			work: Promise.reject(new Error("broke")),
			timeLimitMs: 1000,
			toError: () => new Error("too slow"),
		}),
	).rejects.toThrow("broke")
})

// work that never settles fails with the limit's error once the limit passes
test("withTimeLimit rejects with the limit's error once the limit passes", async () => {
	await expect(
		withTimeLimit({ work: new Promise<never>(() => {}), timeLimitMs: 5, toError: () => new Error("too slow") }),
	).rejects.toThrow("too slow")
})

// work is done within the limit if it settles first, and is not if the limit passes first
test("isDoneWithin says whether the work finished before the limit", async () => {
	// a finished work, a work that never settles, and a work that fails
	expect(await isDoneWithin(Promise.resolve(), 1000)).toBe(true)
	expect(await isDoneWithin(new Promise<never>(() => {}), 5)).toBe(false)
	await expect(isDoneWithin(Promise.reject(new Error("broke")), 1000)).rejects.toThrow("broke")
})

test("9:00 AM in Los Angeles is one hour earlier in UTC after the clocks spring forward and later after they fall back", () => {
	// March 14, 2027 and November 7, 2027 are the days the clocks change
	const toNineAm = (month: number, day: number): string =>
		toInstantFromLocalTime({ year: 2027, month, day, hour: 9, minute: 0 }, LOS_ANGELES).toISOString()
	expect(toNineAm(3, 13)).toBe("2027-03-13T17:00:00.000Z")
	expect(toNineAm(3, 14)).toBe("2027-03-14T16:00:00.000Z")
	expect(toNineAm(11, 6)).toBe("2027-11-06T16:00:00.000Z")
	expect(toNineAm(11, 7)).toBe("2027-11-07T17:00:00.000Z")
})

test("a time the clocks skip reads an hour later and a time they repeat reads as the first of the two", () => {
	// 2:30 AM on March 14 does not exist, so it takes the offset from before and reads as 3:30 AM
	const skipped = toInstantFromLocalTime({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, LOS_ANGELES)
	expect(skipped.toISOString()).toBe("2027-03-14T10:30:00.000Z")
	expect(toLocalDateTime(skipped, LOS_ANGELES)).toEqual({ year: 2027, month: 3, day: 14, hour: 3, minute: 30 })

	// 1:30 AM on November 7 happens twice, and the first is still on daylight time
	const repeated = toInstantFromLocalTime({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, LOS_ANGELES)
	expect(repeated.toISOString()).toBe("2027-11-07T08:30:00.000Z")
	expect(toLocalDateTime(repeated, LOS_ANGELES)).toEqual({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 })
})

test("an instant reads as its local time in a zone, a day behind UTC in the evening", () => {
	// Saturday 01:00 UTC is still Friday evening in Los Angeles
	expect(toLocalDateTime(new Date("2026-12-12T01:00:00Z"), LOS_ANGELES)).toEqual({
		year: 2026,
		month: 12,
		day: 11,
		hour: 17,
		minute: 0,
	})
	expect(toInstantFromLocalTime({ year: 2026, month: 12, day: 11, hour: 17, minute: 0 }, "UTC").toISOString()).toBe(
		"2026-12-11T17:00:00.000Z",
	)
})

test("a zone's id in another case reads the same local time", () => {
	const instant = new Date("2026-12-12T01:00:00Z")
	expect(toLocalDateTime(instant, "america/los_angeles")).toEqual(toLocalDateTime(instant, LOS_ANGELES))
	expect(toLocalDateTime(instant, "AMERICA/LOS_ANGELES")).toEqual(toLocalDateTime(instant, LOS_ANGELES))
})

test("a date at an hour reads in the zone, and an hour of 24 is the next day's midnight", () => {
	expect(toTimeZoneDateInstant("2026-12-11", 12, LOS_ANGELES).toISOString()).toBe("2026-12-11T20:00:00.000Z")
	expect(toTimeZoneDateInstant("2026-12-11", 0, LOS_ANGELES).toISOString()).toBe("2026-12-11T08:00:00.000Z")
	expect(toTimeZoneDateInstant("2026-12-11", 24, LOS_ANGELES).toISOString()).toBe("2026-12-12T08:00:00.000Z")
})

test("a zone's name is short or long, UTC is itself, and a zone the runtime does not know is its id", () => {
	expect(toTimeZoneLabel(LOS_ANGELES, "short")).toBe("PT")
	expect(toTimeZoneLabel(LOS_ANGELES, "long")).toBe("Pacific Time")
	expect(toTimeZoneLabel("UTC", "short")).toBe("UTC")
	expect(toTimeZoneLabel("UTC", "long")).toBe("UTC")

	// a time zone this runtime does not know
	expect(toTimeZoneLabel("Mars/Olympus_Mons", "long")).toBe("Mars/Olympus_Mons")
	expect(isTimeZone(LOS_ANGELES)).toBe(true)
	expect(isTimeZone("Mars/Olympus_Mons")).toBe(false)
})
