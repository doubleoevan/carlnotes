// inspection schedule tests: when a Topic is next due, how many scheduled Inspections are left in its month, and how
// the reserve lowers the manual Inspections cutoff alone
import { expect, test } from "bun:test"
import type { InspectionKind } from "./enums"
import {
	hasReachedMonthlyInspectionLimit,
	type InspectionSchedule,
	type ScheduledInspectionHistoryRow,
	toNextScheduledInspectionAt,
	toScheduledInspectionCount,
	toUpcomingInspectionStarts,
} from "./inspectionSchedule"
import { type MonthlyBudgetCutoff, toMonthlyBudgetCutoffs } from "./plans"
import type { ScheduledSlotChange } from "./scanSchedule"

// an Enterprise user, one Topic's estimate, and its schedule: the first Monday of each month at 9:00 UTC
const ENTERPRISE_ACCESS = { isAdmin: false, plan: "enterprise", budgetOverrideCents: null } as const
const ESTIMATE_CENTS = 2400
const SCHEDULE: InspectionSchedule = {
	scheduledTime: "09:00:00",
	scheduledDayOfWeek: "monday",
	scheduledWeekOfMonth: "first",
}

test("recovery skips missed calendar starts and retries, even without history", () => {
	// Resume exactly at a weekly slot and respect a subsequent skip.
	const resumedSchedule = {
		plan: "enterpriseGrowth" as const,
		inspectionKind: "performance" as const,
		schedule: { ...SCHEDULE, scheduledFrequency: "push" as const },
		hasInstallation: false,
		scheduleResumedAt: new Date("2026-12-14T09:00:00Z"),
		inspectionHistory: [],
	}
	expect(toNextScheduledInspectionAt(resumedSchedule).toISOString()).toBe("2026-12-21T09:00:00.000Z")
	const skippedSlots: ScheduledSlotChange[] = [{ kind: "skip", scheduledSlotDate: "2026-12-21", movedTo: null }]
	expect(toNextScheduledInspectionAt({ ...resumedSchedule, scheduleChanges: skippedSlots }).toISOString()).toBe(
		"2026-12-28T09:00:00.000Z",
	)

	// Discard a failed run from before a monthly pause.
	const inspectionHistory = [toHistoryRow("scheduled", "failed", "2026-12-07T09:00:00Z")]
	expect(
		toNextScheduledInspectionAt({
			...resumedSchedule,
			inspectionHistory,
			schedule: { ...SCHEDULE, scheduledFrequency: "monthly" },
		}).toISOString(),
	).toBe("2027-01-04T09:00:00.000Z")
})

// an Inspection of the history, started at a UTC date
function toHistoryRow(
	trigger: ScheduledInspectionHistoryRow["trigger"],
	status: ScheduledInspectionHistoryRow["status"],
	startedAt: string,
): ScheduledInspectionHistoryRow {
	return { trigger, status, startedAt: new Date(startedAt) }
}

// the scheduled Inspections a Performance Topic has left in the month at a moment, and when its next one is due
function toCount(inspectionHistory: ScheduledInspectionHistoryRow[], now: string): number {
	return toScheduledInspectionCount({
		inspectionKind: "performance",
		schedule: SCHEDULE,
		inspectionHistory,
		now: new Date(now),
	})
}
function toNextAt(inspectionHistory: ScheduledInspectionHistoryRow[]): Date {
	return toNextScheduledInspectionAt({ inspectionKind: "performance", schedule: SCHEDULE, inspectionHistory })
}

// the share of one cutoff kind
function toShare(cutoffs: MonthlyBudgetCutoff[], kind: MonthlyBudgetCutoff["kind"]): number | undefined {
	return cutoffs.find((cutoff) => cutoff.kind === kind)?.budgetShare
}

test("a Topic is next due at the first scheduled moment after its last Inspection started, whatever started it", () => {
	// a creation Inspection, then a manual one after December's moment that moves the schedule to January
	const creation = toHistoryRow("creation", "succeeded", "2026-11-10T00:00:00Z")
	const manual = toHistoryRow("manual", "succeeded", "2026-12-08T00:00:00Z")
	expect(toNextAt([creation])).toEqual(new Date("2026-12-07T09:00:00Z"))
	expect(toNextAt([manual, creation])).toEqual(new Date("2027-01-04T09:00:00Z"))

	// an Inspection earlier on the scheduled day leaves that day's moment due
	const morning = toHistoryRow("manual", "succeeded", "2026-12-07T08:00:00Z")
	expect(toNextAt([morning, creation])).toEqual(new Date("2026-12-07T09:00:00Z"))

	// a later time picked after the month's scheduled Inspection waits for the next month's first Monday, not its 1st
	const scheduled = toHistoryRow("scheduled", "succeeded", "2026-12-07T09:00:00Z")
	const evening = { ...SCHEDULE, scheduledTime: "18:00" }
	const nextAt = toNextScheduledInspectionAt({
		inspectionKind: "performance",
		schedule: evening,
		inspectionHistory: [scheduled],
	})
	expect(nextAt).toEqual(new Date("2027-01-04T18:00:00Z"))
})

test("a failed scheduled Inspection is retried a day later once, and a failed retry waits for the next month", () => {
	// the first failure is retried the next day
	const firstFailure = toHistoryRow("scheduled", "failed", "2026-12-07T09:00:00Z")
	const succeeded = toHistoryRow("scheduled", "succeeded", "2026-11-02T09:00:00Z")
	expect(toNextAt([firstFailure, succeeded])).toEqual(new Date("2026-12-08T09:00:00Z"))

	// a retry that fails waits for January's first Monday
	const retryFailure = toHistoryRow("scheduled", "failed", "2026-12-08T09:00:00Z")
	expect(toNextAt([retryFailure, firstFailure])).toEqual(new Date("2027-01-04T09:00:00Z"))

	// The next scheduled occurrence has a retry of its own, even if fewer than 30 days passed.
	const januaryFailure = toHistoryRow("scheduled", "failed", "2027-01-04T09:00:00Z")
	expect(toNextAt([januaryFailure, retryFailure, firstFailure])).toEqual(new Date("2027-01-05T09:00:00Z"))
	expect(toCount([januaryFailure, retryFailure, firstFailure], "2027-01-04T14:00:00Z")).toBe(1)
})

test("a Topic is in the month's reserve for one scheduled Inspection", () => {
	// due on December 7, read on December 3
	const creation = toHistoryRow("creation", "succeeded", "2026-11-10T00:00:00Z")
	expect(toCount([creation], "2026-12-03T00:00:00Z")).toBe(1)

	// a commit that has not moved starts nothing, so the Topic stays in the reserve after it is due
	expect(toCount([creation], "2026-12-20T00:00:00Z")).toBe(1)

	// a scheduled Inspection under way or succeeded this month takes it out, and a failed one puts it back
	const running = toHistoryRow("scheduled", "running", "2026-12-07T09:00:00Z")
	const failed = toHistoryRow("scheduled", "failed", "2026-12-07T09:00:00Z")
	expect(toCount([running, creation], "2026-12-07T10:00:00Z")).toBe(0)
	expect(toCount([failed, creation], "2026-12-07T14:00:00Z")).toBe(1)

	// a retry that fails waits until January, and a manual Inspection on December 8 moves it to January 4
	const retryFailure = toHistoryRow("scheduled", "failed", "2026-12-08T09:00:00Z")
	const manual = toHistoryRow("manual", "succeeded", "2026-12-08T00:00:00Z")
	expect(toCount([retryFailure, failed], "2026-12-09T00:00:00Z")).toBe(0)
	expect(toCount([manual, creation], "2026-12-09T00:00:00Z")).toBe(0)

	// a scheduled Inspection that succeeded this month holds the month
	const succeeded = toHistoryRow("scheduled", "succeeded", "2026-12-07T09:00:00Z")
	expect(toCount([succeeded], "2026-12-15T00:00:00Z")).toBe(0)
})

test("the reserve lowers the manual Inspections cutoff and no other", () => {
	// a Topic's 5,250 cent estimate in the reserve on the 25000 cent budget lowers it to 79 percent
	const reservedCutoffs = toMonthlyBudgetCutoffs({
		userAccess: ENTERPRISE_ACCESS,
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: 5250,
	})
	expect(toShare(reservedCutoffs, "manualInspections")).toBeCloseTo(0.79, 2)

	// with the scheduled Inspection under way, the fixed shares apply, and no Scan cutoff moved either way
	const openCutoffs = toMonthlyBudgetCutoffs({
		userAccess: ENTERPRISE_ACCESS,
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: 0,
	})
	expect(toShare(openCutoffs, "manualInspections")).toBe(0.8)
	expect(toShare(reservedCutoffs, "manualScans")).toBe(toShare(openCutoffs, "manualScans"))
	expect(toShare(reservedCutoffs, "podcastEpisodes")).toBe(toShare(openCutoffs, "podcastEpisodes"))

	// a $20 budget override sends it to zero and never below, and another plan does not have it
	const overrideCutoffs = toMonthlyBudgetCutoffs({
		userAccess: { ...ENTERPRISE_ACCESS, budgetOverrideCents: 2000 },
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: ESTIMATE_CENTS,
	})
	expect(toShare(overrideCutoffs, "manualInspections")).toBe(0)
	const premiumCutoffs = toMonthlyBudgetCutoffs({
		userAccess: { ...ENTERPRISE_ACCESS, plan: "premium" },
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: ESTIMATE_CENTS,
	})
	expect(toShare(premiumCutoffs, "manualInspections")).toBeUndefined()
})

test("monthly schedules use the selected weekday once per month on every inspection plan", () => {
	// on a plan that allows weekly, monthly must still wait for the last Monday
	for (const plan of ["enterprise", "enterpriseGrowth", "enterpriseScale"] as const) {
		for (const inspectionKind of ["upgrades", "quality", "performance"] as const) {
			const schedule = { ...SCHEDULE, scheduledFrequency: "monthly", scheduledWeekOfMonth: "last" } as const
			const now = new Date("2026-12-01")
			const creation = toHistoryRow("creation", "succeeded", "2026-11-30T12:00:00Z")
			const options = { plan, inspectionKind, schedule, now, inspectionHistory: [creation] }
			expect(toNextScheduledInspectionAt(options)).toEqual(new Date("2026-12-28T09:00:00Z"))
			expect(toScheduledInspectionCount(options)).toBe(1)

			// a scheduled success takes the month out of the reserve even if the schedule changes
			const success = toHistoryRow("scheduled", "succeeded", "2026-12-07T09:00:00Z")
			const completed = { ...options, inspectionHistory: [success, creation], now: new Date("2026-12-08") }
			expect(toScheduledInspectionCount(completed)).toBe(0)
			expect(toNextScheduledInspectionAt(completed)).toEqual(new Date("2027-01-25T09:00:00Z"))
		}
	}
})

test("weekly eligibility follows the owner’s current plan even after a downgrade", () => {
	// December has four Mondays. Enterprise includes weekly Tech Stack, Growth and Scale include all three
	for (const plan of ["enterprise", "enterpriseGrowth", "enterpriseScale"] as const) {
		for (const inspectionKind of ["upgrades", "quality", "performance"] as const) {
			const options = {
				plan,
				inspectionKind,
				now: new Date("2026-12-01"),
				inspectionHistory: [toHistoryRow("creation", "succeeded", "2026-11-30T12:00:00Z")],
			}
			const count = plan === "enterprise" && inspectionKind !== "upgrades" ? 1 : 4
			expect(toScheduledInspectionCount({ ...options, schedule: { ...SCHEDULE, scheduledFrequency: "weekly" } })).toBe(
				count,
			)
			expect(toScheduledInspectionCount({ ...options, schedule: { ...SCHEDULE, scheduledFrequency: null } })).toBe(
				count,
			)
		}
	}
})

test("Growth and Scale keep the UTC weekday and one retry across a month boundary", () => {
	for (const plan of ["enterpriseGrowth", "enterpriseScale"] as const) {
		const options = {
			plan,
			inspectionKind: "performance" as const,
			schedule: SCHEDULE,
			inspectionHistory: [toHistoryRow("creation", "succeeded", "2026-11-30T12:00:00Z")],
		}
		expect(toNextScheduledInspectionAt(options).toISOString()).toBe("2026-12-07T09:00:00.000Z")
		expect(toScheduledInspectionCount({ ...options, now: new Date("2026-12-01") })).toBe(4)
		const failed = toHistoryRow("scheduled", "failed", "2026-12-07T09:00:00Z")
		expect(toNextScheduledInspectionAt({ ...options, inspectionHistory: [failed] }).toISOString()).toBe(
			"2026-12-08T09:00:00.000Z",
		)
		const retry = toHistoryRow("scheduled", "failed", "2026-12-08T09:00:00Z")
		expect(toNextScheduledInspectionAt({ ...options, inspectionHistory: [retry, failed] }).toISOString()).toBe(
			"2026-12-14T09:00:00.000Z",
		)
	}
})

test("a Los Angeles Topic's month and weekday are read in Los Angeles", () => {
	// December 2026's last Thursday is the 31st, and 6:00 PM there is 02:00 UTC on January 1
	const schedule: InspectionSchedule = {
		scheduledFrequency: "monthly",
		scheduledTime: "18:00",
		scheduledDayOfWeek: "thursday",
		scheduledWeekOfMonth: "last",
		scheduledTimeZone: "America/Los_Angeles",
	}
	const creation = toHistoryRow("creation", "succeeded", "2026-11-30T12:00:00Z")
	const options = {
		plan: "enterprise" as const,
		inspectionKind: "performance" as const,
		schedule,
		inspectionHistory: [creation],
	}
	expect(toNextScheduledInspectionAt(options).toISOString()).toBe("2027-01-01T02:00:00.000Z")

	// that Inspection records December in Los Angeles, though it started in January in UTC
	const success = toHistoryRow("scheduled", "succeeded", "2027-01-01T02:00:00Z")
	const completed = { ...options, inspectionHistory: [success, creation] }
	expect(hasReachedMonthlyInspectionLimit({ ...completed, now: new Date("2027-01-01T03:00:00Z") })).toBe(true)
	expect(toNextScheduledInspectionAt(completed).toISOString()).toBe("2027-01-29T02:00:00.000Z")

	// a weekly Monday at 6:00 PM in Los Angeles is Tuesday in UTC, and the creation's own Monday evening comes first
	const weeklySchedule: InspectionSchedule = { ...schedule, scheduledFrequency: "weekly", scheduledDayOfWeek: "monday" }
	const weekly = { ...options, plan: "enterpriseGrowth" as const, schedule: weeklySchedule }
	expect(toNextScheduledInspectionAt(weekly).toISOString()).toBe("2026-12-01T02:00:00.000Z")
})

test("a moved Inspection is due at its new time and a skipped one waits for the next slot", () => {
	// a weekly Monday Topic on Growth, created on November 30
	const options = {
		plan: "enterpriseGrowth" as const,
		inspectionKind: "performance" as const,
		schedule: { ...SCHEDULE, scheduledFrequency: "weekly" as const },
		inspectionHistory: [toHistoryRow("creation", "succeeded", "2026-11-30T12:00:00Z")],
	}
	const moved: ScheduledSlotChange[] = [
		{ kind: "move", scheduledSlotDate: "2026-12-07", movedTo: new Date("2026-12-09T15:00:00Z") },
	]
	const skipped: ScheduledSlotChange[] = [{ kind: "skip", scheduledSlotDate: "2026-12-07", movedTo: null }]
	expect(toNextScheduledInspectionAt({ ...options, scheduleChanges: moved }).toISOString()).toBe(
		"2026-12-09T15:00:00.000Z",
	)
	expect(toNextScheduledInspectionAt({ ...options, scheduleChanges: skipped }).toISOString()).toBe(
		"2026-12-14T09:00:00.000Z",
	)

	// the skipped Monday leaves December with three
	const now = new Date("2026-12-01")
	expect(toScheduledInspectionCount({ ...options, now })).toBe(4)
	expect(toScheduledInspectionCount({ ...options, now, scheduleChanges: skipped })).toBe(3)

	// a skipped month waits for the next one
	const monthlySchedule: InspectionSchedule = {
		...SCHEDULE,
		scheduledFrequency: "monthly",
		scheduledWeekOfMonth: "last",
	}
	const skippedMonth: ScheduledSlotChange[] = [{ kind: "skip", scheduledSlotDate: "2026-12-28", movedTo: null }]
	expect(
		toNextScheduledInspectionAt({ ...options, schedule: monthlySchedule, scheduleChanges: skippedMonth }).toISOString(),
	).toBe("2027-01-25T09:00:00.000Z")

	// three skipped months in a row, past one lookahead window, wait for the fourth month's last Monday
	const skippedMonths: ScheduledSlotChange[] = ["2026-12-28", "2027-01-25", "2027-02-22"].map((scheduledSlotDate) => ({
		kind: "skip",
		scheduledSlotDate,
		movedTo: null,
	}))
	expect(
		toNextScheduledInspectionAt({
			...options,
			schedule: monthlySchedule,
			scheduleChanges: skippedMonths,
		}).toISOString(),
	).toBe("2027-03-29T09:00:00.000Z")
})

// the calendar's starts of a weekly Upgrades Topic, which starts each Monday at 9:00 UTC, from December 6 to 20, 2026
function toUpcomingLabels(
	inspectionHistory: ScheduledInspectionHistoryRow[],
	now: string,
	scheduleChanges: ScheduledSlotChange[] = [],
): string[] {
	return toUpcomingInspectionStarts({
		plan: "enterprise",
		inspectionKind: "upgrades",
		schedule: SCHEDULE,
		scheduleChanges,
		inspectionHistory,
		from: new Date("2026-12-06T00:00:00Z"),
		to: new Date("2026-12-21T00:00:00Z"),
		now: new Date(now),
	}).map(({ startsAt, state }) => `${startsAt.toISOString()} ${state}`)
}

test("the calendar shows a weekly Inspection's next slots, its skipped slot, and its retry", () => {
	// a succeeded Inspection on December 7 leaves the 14th, and a skip of the 14th shows it skipped
	const succeeded = [toHistoryRow("scheduled", "succeeded", "2026-12-07T09:00:00Z")]
	expect(toUpcomingLabels(succeeded, "2026-12-07T12:00:00Z")).toEqual(["2026-12-14T09:00:00.000Z scheduled"])
	expect(
		toUpcomingLabels(succeeded, "2026-12-07T12:00:00Z", [
			{ kind: "skip", scheduledSlotDate: "2026-12-14", movedTo: null },
		]),
	).toEqual(["2026-12-14T09:00:00.000Z skipped"])

	// a failed scheduled Inspection retries once a day later, then waits for the next slot
	const failed = [toHistoryRow("scheduled", "failed", "2026-12-07T09:00:00Z")]
	expect(toUpcomingLabels(failed, "2026-12-07T12:00:00Z")).toEqual([
		"2026-12-08T09:00:00.000Z retry",
		"2026-12-14T09:00:00.000Z scheduled",
	])
})

test("a Topic that starts on a push has no upcoming start", () => {
	// a Scale Security Topic saved On push with the GitHub App
	const upcomingStarts = toUpcomingInspectionStarts({
		plan: "enterpriseScale",
		hasInstallation: true,
		inspectionKind: "security" as InspectionKind,
		schedule: { ...SCHEDULE, scheduledFrequency: "push" },
		inspectionHistory: [toHistoryRow("manual", "succeeded", "2026-12-07T09:00:00Z")],
		from: new Date("2026-12-06T00:00:00Z"),
		to: new Date("2026-12-21T00:00:00Z"),
		now: new Date("2026-12-07T12:00:00Z"),
	})
	expect(upcomingStarts).toEqual([])

	// and no scheduled Inspection for the month's estimate, before its first Inspection too
	expect(
		toScheduledInspectionCount({
			plan: "enterpriseScale",
			hasInstallation: true,
			inspectionKind: "security" as InspectionKind,
			schedule: { ...SCHEDULE, scheduledFrequency: "push" },
			inspectionHistory: [],
			now: new Date("2026-12-07T12:00:00Z"),
		}),
	).toBe(0)
})
