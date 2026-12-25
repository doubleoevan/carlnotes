// upcoming start tests: the slot due now, later and skipped slots, a running Scan, and the daily Scans cutoff's seven
// day spacing through the end of the UTC month
import { expect, test } from "bun:test"
import { toTestScanSchedule } from "./scanCalendarTestFixtures"
import type { ScheduledSlotChange } from "./scanSchedule"
import { toUpcomingScanStarts, type UpcomingStart } from "./upcomingScans"

// a daily schedule at 9:00 AM in Los Angeles, which reads 17:00 UTC in December, saved long before it
const DAILY = toTestScanSchedule()

// December 9, 2026 at 10:00 AM in Los Angeles, an hour after that day's slot
const NOW = new Date("2026-12-09T18:00:00Z")

// the starts of the daily schedule from December 9 to a UTC date, as dates and states
function toTestUpcomingStarts(
	options: {
		to?: string
		recordedScheduledSlotAts?: Date[]
		scheduleChanges?: ScheduledSlotChange[]
		hasRunningScan?: boolean
		dailyScansCutoff?: { lastSucceededScanAt: Date | null } | null
	} = {},
): string[] {
	const upcomingStarts = toUpcomingScanStarts({
		schedule: DAILY,
		scheduleChanges: options.scheduleChanges ?? [],
		recordedScheduledSlotAts: options.recordedScheduledSlotAts ?? [],
		hasRunningScan: options.hasRunningScan ?? false,
		dailyScansCutoff: options.dailyScansCutoff ?? null,
		from: new Date("2026-12-09T08:00:00Z"),
		to: new Date(options.to ?? "2026-12-12T08:00:00Z"),
		now: NOW,
	})
	return upcomingStarts.map(toStartLabel)
}

// a start as its instant and its state
function toStartLabel({ startsAt, state }: UpcomingStart): string {
	return `${startsAt.toISOString()} ${state}`
}

test("the slot owed now shows until its Scan runs, then the later slots", () => {
	// today's slot is due until a scheduled Scan records it
	expect(toTestUpcomingStarts()).toEqual([
		"2026-12-09T17:00:00.000Z scheduled",
		"2026-12-10T17:00:00.000Z scheduled",
		"2026-12-11T17:00:00.000Z scheduled",
	])
	expect(toTestUpcomingStarts({ recordedScheduledSlotAts: [new Date("2026-12-09T17:00:00Z")] })).toEqual([
		"2026-12-10T17:00:00.000Z scheduled",
		"2026-12-11T17:00:00.000Z scheduled",
	])

	// a running Scan is its own entry, so the slot it runs for is left out
	expect(toTestUpcomingStarts({ hasRunningScan: true })).toEqual([
		"2026-12-10T17:00:00.000Z scheduled",
		"2026-12-11T17:00:00.000Z scheduled",
	])
})

test("a skipped slot shows skipped and a moved slot shows at its new time", () => {
	const scheduleChanges: ScheduledSlotChange[] = [
		{ kind: "skip", scheduledSlotDate: "2026-12-10", movedTo: null },
		{ kind: "move", scheduledSlotDate: "2026-12-11", movedTo: new Date("2026-12-11T22:00:00Z") },
	]
	expect(
		toTestUpcomingStarts({ recordedScheduledSlotAts: [new Date("2026-12-09T17:00:00Z")], scheduleChanges }),
	).toEqual(["2026-12-10T17:00:00.000Z skipped", "2026-12-11T22:00:00.000Z scheduled"])
})

test("past the daily Scans cutoff a daily Topic scans every seven days until the UTC month turns", () => {
	// a succeeded Scan at December 9's slot leaves the 16th, 23rd and 30th, drops the 31st, and starts January 1 as
	// scheduled
	expect(
		toTestUpcomingStarts({
			to: "2027-01-02T08:00:00Z",
			recordedScheduledSlotAts: [new Date("2026-12-09T17:00:00Z")],
			dailyScansCutoff: { lastSucceededScanAt: new Date("2026-12-09T17:00:00Z") },
		}),
	).toEqual([
		"2026-12-16T17:00:00.000Z scheduled",
		"2026-12-23T17:00:00.000Z scheduled",
		"2026-12-30T17:00:00.000Z scheduled",
		"2027-01-01T17:00:00.000Z scheduled",
	])

	// a Scan that ended off the slot waits for the first sweep seven days later, on that day
	expect(
		toTestUpcomingStarts({
			to: "2026-12-17T08:00:00Z",
			recordedScheduledSlotAts: [new Date("2026-12-09T17:00:00Z")],
			dailyScansCutoff: { lastSucceededScanAt: new Date("2026-12-09T17:20:00Z") },
		}),
	).toEqual(["2026-12-16T17:30:00.000Z scheduled"])

	// a Topic with no succeeded Scan starts its due slot at once
	expect(toTestUpcomingStarts({ to: "2026-12-11T08:00:00Z", dailyScansCutoff: { lastSucceededScanAt: null } })).toEqual(
		["2026-12-09T17:00:00.000Z scheduled"],
	)
})

test("past the daily Scans cutoff a later range spaces its starts from the slot owed now", () => {
	// the starts of the daily schedule past the cutoff in a range, with December 9's slot recorded
	const toCutoffStarts = ({ now, lastSucceededScanAt, from, to }: Record<string, string>): string[] =>
		toUpcomingScanStarts({
			schedule: DAILY,
			scheduleChanges: [],
			recordedScheduledSlotAts: [new Date("2026-12-09T17:00:00Z")],
			hasRunningScan: false,
			dailyScansCutoff: { lastSucceededScanAt: new Date(lastSucceededScanAt ?? "") },
			from: new Date(from ?? ""),
			to: new Date(to ?? ""),
			now: new Date(now ?? ""),
		}).map(toStartLabel)

	// a Scan that succeeded at 00:20 UTC on December 10 holds December 16's slot to 00:30 UTC on the 17th, past the
	// range
	expect(
		toCutoffStarts({
			now: "2026-12-10T18:00:00Z",
			lastSucceededScanAt: "2026-12-10T00:20:00Z",
			from: "2026-12-16T00:00:00Z",
			to: "2026-12-17T00:00:00Z",
		}),
	).toEqual([])

	// a Scan at December 9's slot starts the 16th, then the 23rd, so the week of December 20 holds the 23rd alone
	expect(
		toCutoffStarts({
			now: "2026-12-09T18:00:00Z",
			lastSucceededScanAt: "2026-12-09T17:00:00Z",
			from: "2026-12-20T08:00:00Z",
			to: "2026-12-28T08:00:00Z",
		}),
	).toEqual(["2026-12-23T17:00:00.000Z scheduled"])
})
