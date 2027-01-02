// scheduled topic filter tests: every frequency starts at its slot, what records a slot and what does not, the order
// the sweep reads, the narrow reads in sql, and the daily topic limit
import { afterEach, expect, test } from "bun:test"
import type { Frequency } from "@carlnotes/contracts/enums"
import { toTestScanSchedule } from "@carlnotes/contracts/scanCalendarTestFixtures"
import { toInstantFromLocalTime } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { isWithinDailyTopicLimit } from "@carlnotes/db/dailyTopicLimits"
import { loadRecordedScheduledSlotAts } from "@carlnotes/db/scheduledScanReads"
import {
	loadScanTopicScheduleRows,
	type ScanTopicScheduleRow,
	type ScheduledTopicSlot,
	toScheduledTopicSlots,
} from "./scheduledTopicFilter"

// the connection pool's own query, put back after each test
afterEach(() => {
	restoreConnectionPool()
})

// a local time in Los Angeles in December 2026 as an instant
function inLosAngeles(day: number, hour: number, minute = 0): Date {
	return toInstantFromLocalTime({ year: 2026, month: 12, day, hour, minute }, "America/Los_Angeles")
}

// a scanned Topic at 9:00 AM in Los Angeles on Mondays, the second week for monthly, saved long ago
function toScanTopicScheduleRow(
	topicId: string,
	frequency: Frequency,
	scheduleRow: Partial<ScanTopicScheduleRow> = {},
): ScanTopicScheduleRow {
	return {
		topicId,
		...toTestScanSchedule({ frequency, scheduledWeekOfMonth: "second" }),
		hasCompletedScan: true,
		...scheduleRow,
	}
}

// the Topics the rule schedules at a moment, given each Topic's recorded slots
function toTestScheduledTopicSlots(
	scheduleRows: ScanTopicScheduleRow[],
	now: Date,
	recordedScheduledSlotAtsByTopicId = new Map<string, Date[]>(),
): ScheduledTopicSlot[] {
	return toScheduledTopicSlots({
		scheduleRows,
		recordedScheduledSlotAtsByTopicId,
		scheduleChangesByTopicId: new Map(),
		now,
	})
}

test("every frequency starts at its slot, and not a minute before", () => {
	// Monday December 14, 2026 is a weekday, a Monday, and the second Monday of the month
	const scheduleRows = (["daily", "weekdays", "weekly", "monthly"] as const).map((frequency) =>
		toScanTopicScheduleRow(frequency, frequency),
	)
	expect(toTestScheduledTopicSlots(scheduleRows, inLosAngeles(14, 8, 59))).toEqual([])
	const slot = inLosAngeles(14, 9)
	expect(toTestScheduledTopicSlots(scheduleRows, slot)).toEqual(
		["daily", "monthly", "weekdays", "weekly"].map((topicId) => ({ topicId, scheduledSlotAt: slot, startsAt: slot })),
	)
})

test("a manual Scan before the slot spends nothing, and a scheduled Scan spends the slot until the next one", () => {
	// a manual Scan records no slot, so the 9:00 AM slot is due
	const daily = [toScanTopicScheduleRow("daily", "daily")]
	expect(toTestScheduledTopicSlots(daily, inLosAngeles(14, 9, 15))).toHaveLength(1)

	// a scheduled Scan, or the failed row a spent key budget writes, records the slot, so the rest of the day is quiet
	const spent = new Map([["daily", [inLosAngeles(14, 9)]]])
	expect(toTestScheduledTopicSlots(daily, inLosAngeles(14, 9, 15), spent)).toEqual([])
	expect(toTestScheduledTopicSlots(daily, inLosAngeles(15, 9), spent)).toHaveLength(1)
})

test("a Topic the dispatch limit leaves waits until its period ends, and starts no catch up after it", () => {
	// a daily slot left unrecorded all day is still due at 11:45 PM
	const daily = [toScanTopicScheduleRow("daily", "daily")]
	expect(toTestScheduledTopicSlots(daily, inLosAngeles(14, 23, 45))).toHaveLength(1)

	// after midnight in Los Angeles the missed slot is gone until today's 9:00 AM
	expect(toTestScheduledTopicSlots(daily, inLosAngeles(15, 0, 15))).toEqual([])

	// a weekly slot left unrecorded on Monday is due all week, then gone on Sunday
	const weekly = [toScanTopicScheduleRow("weekly", "weekly")]
	expect(toTestScheduledTopicSlots(weekly, inLosAngeles(19, 23))).toHaveLength(1)
	expect(toTestScheduledTopicSlots(weekly, inLosAngeles(20, 8))).toEqual([])
})

test("a Topic with no completed Scan starts first for its first Scan, which spends no slot", () => {
	// a first Scan is due at once, whatever its schedule says
	const firstScan = toScanTopicScheduleRow("first", "weekly", { hasCompletedScan: false })
	expect(toTestScheduledTopicSlots([firstScan], inLosAngeles(16, 3))).toEqual([
		{ topicId: "first", scheduledSlotAt: null, startsAt: null },
	])

	// it comes before a Topic whose slot came earlier
	const earlier = toScanTopicScheduleRow("earlier", "daily", { scheduledTime: "02:00:00" })
	expect(toTestScheduledTopicSlots([earlier, firstScan], inLosAngeles(16, 3)).map((slot) => slot.topicId)).toEqual([
		"first",
		"earlier",
	])
})

test("Topics start by their slot, and two that share a slot start in id order", () => {
	// b and a share 9:00 AM, and c's 8:00 AM came first
	const scheduleRows = [
		toScanTopicScheduleRow("b", "daily"),
		toScanTopicScheduleRow("a", "daily"),
		toScanTopicScheduleRow("c", "daily", { scheduledTime: "08:00:00" }),
	]
	expect(toTestScheduledTopicSlots(scheduleRows, inLosAngeles(14, 9, 30)).map((slot) => slot.topicId)).toEqual([
		"c",
		"a",
		"b",
	])
})

test("the schedule read is one narrow row for each scan Topic, with its completed Scan in sql", async () => {
	// the read leaves out every inspection Topic and names only the schedule columns
	const sentQueries = stubConnectionPool()
	await loadScanTopicScheduleRows()
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toContain('where ("topics"."topic_kind" in (')
	expect(sentQueries[0]?.values).not.toContain("inspection")
	expect(sentQueries[0]?.text).not.toContain('"topics"."prompt"')

	// a closing account's Topics wait for its close to delete them, so the sweep starts no Scan of them
	expect(sentQueries[0]?.text).toContain(
		'not exists (select "id" from "users" where ("users"."id" = "topics"."owner_id" and "users"."closing_at" is not null))',
	)

	// the completed Scan is one of the Topic's own
	expect(sentQueries[0]?.text).toContain('"scans"."topic_id" = "topics"."id"')

	// a running Scan, and a failed one that was dispatched and never picked up, is no completed Scan
	expect(sentQueries[0]?.text).toContain("<> 'running'")
	expect(sentQueries[0]?.text).toContain(
		`not ("scans"."status" = 'failed' and "scans"."dispatched_at" is not null and "scans"."picked_up_at" is null)`,
	)
})

test("the spent slots are read for the Topics named, or for every Topic, a month and a day back", async () => {
	// an empty list of Topics reads nothing
	const sentQueries = stubConnectionPool()
	expect(await loadRecordedScheduledSlotAts([], new Date())).toEqual(new Map())
	expect(sentQueries).toEqual([])

	// the Topics' recorded slots from 33 days back
	const now = new Date("2026-12-14T17:00:00Z")
	await loadRecordedScheduledSlotAts(["topic-1"], now)
	expect(sentQueries[0]?.text).toContain('"scans"."scheduled_slot_at" >= $')
	expect(sentQueries[0]?.values).toEqual(
		expect.arrayContaining([["topic-1"], new Date(now.getTime() - 33 * 86_400_000).toISOString()]),
	)

	// the sweep's read names no Topic, so no id list grows with the Topics
	await loadRecordedScheduledSlotAts(null, now)
	expect(sentQueries[1]?.text).not.toContain('"scans"."topic_id" = any')
	for (const query of sentQueries) {
		expect(query.text).toContain('order by "scans"."topic_id", "scans"."scheduled_slot_at", "scans"."id"')
		expect(query.values).toContain(500)
	}
})

// the daily topic limit binds the Topics already there, not only the ones being written
test("the sweep runs only the daily Topics inside their owner's allowance", () => {
	const allowance = new Set(["kept"])

	// a daily Topic inside the allowance runs, and one outside it is skipped
	expect(isWithinDailyTopicLimit({ id: "kept", frequency: "daily" }, allowance)).toBe(true)
	expect(isWithinDailyTopicLimit({ id: "dropped", frequency: "daily" }, allowance)).toBe(false)

	// weekdays draws on the same allowance as daily, or it would be a free way around the limit
	expect(isWithinDailyTopicLimit({ id: "dropped", frequency: "weekdays" }, allowance)).toBe(false)
	expect(isWithinDailyTopicLimit({ id: "kept", frequency: "weekdays" }, allowance)).toBe(true)

	// a weekly, a biweekly or a monthly Topic draws on no daily allowance, so the limit never reaches it
	expect(isWithinDailyTopicLimit({ id: "dropped", frequency: "weekly" }, allowance)).toBe(true)
	expect(isWithinDailyTopicLimit({ id: "dropped", frequency: "biweekly" }, allowance)).toBe(true)
	expect(isWithinDailyTopicLimit({ id: "dropped", frequency: "monthly" }, allowance)).toBe(true)
	expect(isWithinDailyTopicLimit({ id: "dropped", frequency: "weekly" }, undefined)).toBe(true)

	// an owner with no daily Topics in this sweep has no allowance read, and no daily Topic to run either
	expect(isWithinDailyTopicLimit({ id: "kept", frequency: "daily" }, undefined)).toBe(false)
})
