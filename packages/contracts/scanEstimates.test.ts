// scan estimate tests: one Scan's estimate from the Topic's average, its owner's, or the default, and a monthly Topic's
// Scans left before and after its Scan of the month
import { expect, test } from "bun:test"
import { toTestScanSchedule } from "./scanCalendarTestFixtures"
import { DEFAULT_SCAN_ESTIMATE_CENTS, toScanEstimateCents } from "./scanEstimates"
import { toUpcomingScanStarts } from "./upcomingScans"

// a monthly schedule on the second Wednesday at 9:00 AM in Los Angeles, which is December 9 at 17:00 UTC
const MONTHLY = toTestScanSchedule({
	frequency: "monthly",
	scheduledDayOfWeek: "wednesday",
	scheduledWeekOfMonth: "second",
})

// the monthly Topic's scheduled Scans left before the UTC month turns
function toScheduledLeftCount({
	now,
	recordedScheduledSlotAts,
}: {
	now: Date
	recordedScheduledSlotAts: Date[]
}): number {
	const upcomingStarts = toUpcomingScanStarts({
		schedule: MONTHLY,
		scheduleChanges: [],
		recordedScheduledSlotAts,
		hasRunningScan: false,
		dailyScansCutoff: null,
		from: now,
		to: new Date("2027-01-01T00:00:00Z"),
		now,
	})
	return upcomingStarts.filter((upcomingStart) => upcomingStart.state !== "skipped").length
}

test("one Scan's estimate is its Topic's average of real costs", () => {
	// ten Scans that cost $3.50 in all with their Podcast Episodes and films
	const topicScanCostDollars = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.2, 0.3, 0.2]
	expect(toScanEstimateCents({ topicScanCostDollars, ownerScanCostDollars: [0.9] })).toBe(35)
})

test("a Topic with no Scan yet reads its owner's average, and an owner's first Topic the default", () => {
	expect(toScanEstimateCents({ topicScanCostDollars: [], ownerScanCostDollars: [0.2, 0.36] })).toBe(28)
	expect(toScanEstimateCents({ topicScanCostDollars: [], ownerScanCostDollars: [] })).toBe(DEFAULT_SCAN_ESTIMATE_CENTS)
})

test("a monthly Topic has one Scan left until its Scan of the month starts, and none after", () => {
	// an hour before its slot, its one Scan of the month is still to come
	expect(toScheduledLeftCount({ now: new Date("2026-12-09T16:00:00Z"), recordedScheduledSlotAts: [] })).toBe(1)

	// once that Scan recorded its slot, the month holds no other
	const scheduledLeftAfter = toScheduledLeftCount({
		now: new Date("2026-12-09T18:00:00Z"),
		recordedScheduledSlotAts: [new Date("2026-12-09T17:00:00Z")],
	})
	expect(scheduledLeftAfter).toBe(0)
})
