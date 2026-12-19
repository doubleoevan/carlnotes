// inspection schedule tests: when a Topic is next due, how many scheduled Inspections are left in its month, its
// estimate, and how the reserve lowers the manual Inspections cutoff alone
import { expect, test } from "bun:test"
import {
	type InspectionSchedule,
	type ScheduledInspectionHistoryRow,
	toInspectionEstimateCents,
	toMonthlyScheduledMoment,
	toNextScheduledInspectionAt,
	toScheduledInspectionCount,
} from "./inspectionSchedule"
import { type MonthlyBudgetCutoff, toMonthlyBudgetCutoffs } from "./plans"

// an Enterprise user, one Topic's estimate, and its schedule: the first Monday of each month at 9:00 UTC
const ENTERPRISE_ACCESS = { isAdmin: false, plan: "enterprise", budgetOverrideCents: null } as const
const ESTIMATE_CENTS = 2400
const SCHEDULE: InspectionSchedule = {
	scheduledTime: "09:00:00",
	scheduledDayOfWeek: "monday",
	scheduledWeekOfMonth: "first",
}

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

test("a monthly kind's moment is the month's first scheduled weekday at the scheduled time, in UTC", () => {
	// December 2026 starts on a Tuesday, so its first Monday is the 7th, and November 2026 starts on a Sunday
	expect(toMonthlyScheduledMoment({ year: 2026, month: 11, schedule: SCHEDULE })).toEqual(
		new Date("2026-12-07T09:00:00Z"),
	)
	expect(
		toMonthlyScheduledMoment({
			year: 2026,
			month: 10,
			schedule: { scheduledTime: "21:30", scheduledDayOfWeek: "sunday", scheduledWeekOfMonth: "first" },
		}),
	).toEqual(new Date("2026-11-01T21:30:00Z"))

	// a month past December is January of the next year
	expect(toMonthlyScheduledMoment({ year: 2026, month: 12, schedule: SCHEDULE })).toEqual(
		new Date("2027-01-04T09:00:00Z"),
	)
})

test("the second, third, and last scheduled weekdays count on from the first one or back from the month's last day", () => {
	// December 2026's Mondays are the 7th, 14th, 21st, and 28th, and its last day, the 31st, is a Thursday
	const toDecemberMoment = (scheduledWeekOfMonth: InspectionSchedule["scheduledWeekOfMonth"]): Date =>
		toMonthlyScheduledMoment({ year: 2026, month: 11, schedule: { ...SCHEDULE, scheduledWeekOfMonth } })
	expect(toDecemberMoment("second")).toEqual(new Date("2026-12-14T09:00:00Z"))
	expect(toDecemberMoment("third")).toEqual(new Date("2026-12-21T09:00:00Z"))
	expect(toDecemberMoment("last")).toEqual(new Date("2026-12-28T09:00:00Z"))

	// a last weekday that is the month's last day is that day, here Thursday the 31st
	expect(
		toMonthlyScheduledMoment({
			year: 2026,
			month: 11,
			schedule: { ...SCHEDULE, scheduledDayOfWeek: "thursday", scheduledWeekOfMonth: "last" },
		}),
	).toEqual(new Date("2026-12-31T09:00:00Z"))
})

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

test("the estimate scales the size default by the last succeeded totals, held at 500 cents", () => {
	// totals that read the size estimated average to their mean, and a low mean is held at the minimum
	const toEstimate = (succeededTotalCostDollars: number[], readBytes: number, inspectableBytes: number): number =>
		toInspectionEstimateCents({
			inspectionKind: "performance",
			defaultInspectionModel: "anthropicPremium",
			scopeBytes: succeededTotalCostDollars.length ? { hotPathIo: inspectableBytes } : undefined,
			succeededInspectionCosts: succeededTotalCostDollars.map((totalCostDollars) => ({
				totalCostDollars,
				inspectableBytes: readBytes,
				finderDollars: totalCostDollars - 2,
				subjectBytes: { hotPathIo: readBytes },
			})),
			inspectableBytes,
		})
	expect(toEstimate([22.1, 23.4, 25], 3_000_000, 3_000_000)).toBe(2350)
	expect(toEstimate([9, 10, 11], 3_000_000, 3_000_000)).toBe(1000)
	expect(toEstimate([3, 4, 5], 3_000_000, 3_000_000)).toBe(500)

	// Keep the two dollars of finishing spend fixed while halving finder work.
	expect(toEstimate([90.8], 14_800_000, 14_800_000)).toBe(9080)
	expect(toEstimate([90.8], 14_800_000, 7_400_000)).toBe(4640)

	// with no succeeded Inspection the measured size sets it
	expect(toEstimate([], 0, 2_900_000)).toBe(15567)
	expect(toEstimate([], 0, 14_800_000)).toBe(75079)
	expect(toEstimate([], 0, 600_000)).toBe(4065)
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

test("a first full quote prices overlapping Performance areas once", () => {
	const inspection = {
		inspectionKind: "performance" as const,
		defaultInspectionModel: "anthropicPremium" as const,
		inspectableBytes: 6_564_979,
		succeededInspectionCosts: [],
	}
	// Replay the saved file sizes with no complete baseline.
	const scopeBytes = {
		aiCalls: 93_521,
		hotPathIo: 6_564_979,
		databaseQueries: 4_592_321,
		capacityAndDeploys: 1_257_520,
		concurrencyAndJobs: 4_075_765,
		memoryAndAllocation: 6_564_979,
		frontendRenderingAndBundle: 3_608_715,
	}
	expect(toInspectionEstimateCents({ ...inspection, scopeBytes })).toBe(toInspectionEstimateCents(inspection))
})

test("a five-subject baseline scales only paid reading as subjects narrow and new ones enter", () => {
	const subjectBytes = {
		hotPathIo: 1000000,
		memoryAndAllocation: 1000000,
		databaseQueries: 1000000,
		concurrencyAndJobs: 1000000,
		frontendRenderingAndBundle: 1000000,
	}
	const completedInspectionCost = { totalCostDollars: 110, finderDollars: 100, inspectableBytes: 1000000, subjectBytes }
	const estimateOptions = {
		inspectionKind: "performance" as const,
		inspectionModel: "anthropicPremium" as const,
		defaultInspectionModel: "anthropicPremium" as const,
		inspectableBytes: 1000000,
		succeededInspectionCosts: [completedInspectionCost],
	}
	// Reduce two old scopes by half and keep the ten dollars of fixed work.
	const smallerSubjectBytes = { ...subjectBytes, concurrencyAndJobs: 500000, databaseQueries: 500000 }
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: subjectBytes })).toBe(11000)
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: smallerSubjectBytes })).toBe(9000)
	// Use the measured default rate for the two subjects absent from that read.
	const expanded = { ...smallerSubjectBytes, aiCalls: 122000, capacityAndDeploys: 87000 }
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: expanded })).toBe(9322)
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: {} })).toBe(1000)
	// Preserve an observed free subject when the rest of the pass cost money.
	const measured = { ...completedInspectionCost, subjectDollars: { hotPathIo: 0, databaseQueries: 100 } }
	expect(
		toInspectionEstimateCents({
			...estimateOptions,
			scopeBytes: { hotPathIo: 1000000 },
			succeededInspectionCosts: [measured],
		}),
	).toBe(1000)
})
