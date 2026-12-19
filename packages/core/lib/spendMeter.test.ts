import { expect, test } from "bun:test"
import type { MonthlySpend } from "@carlnotes/contracts/activity"
import { type MonthlyBudgetCutoff, toMonthlyBudgetCutoffs } from "@carlnotes/contracts/plans"
import { MONTHLY_BUDGET_CUTOFF_COPY } from "./monthlyBudgetCutoffCopy"
import {
	toCutoffClause,
	toCutoffMarkerState,
	toCutoffMarkers,
	toSpendAmountLabel,
	toSpendMeterModel,
	toSpendMeterStatusLine,
} from "./spendMeter"

// a metered account with no configured checkpoints
const ACTIVITY: MonthlySpend = {
	scanSpendCents: 0,
	chatSpendCents: 0,
	podcastEpisodeSpendCents: 0,
	inspectionSpendCents: 0,
	budgetCents: 1000,
	monthlyBudgetCutoffs: [],
}

test("the upgrade link follows the displayed percent across the rounded 100% boundary", () => {
	for (const [scanSpendCents, percent, isUpgradeVisible] of [
		[994, 99, false],
		[995, 100, true],
		[999, 100, true],
		[1000, 100, true],
		[1200, 100, true],
	] as const) {
		// preserve the web's link visibility before, at, and after the rounded boundary
		const meter = toSpendMeterModel({ ...ACTIVITY, scanSpendCents })
		expect(meter.budgetUsedPercent).toBe(percent)
		expect(meter.isUpgradeVisible).toBe(isUpgradeVisible)
		expect(meter.budgetUsedShare).toBe(scanSpendCents / ACTIVITY.budgetCents)
	}
})

test("segment order, widths, and the podcast legend use the same budget amounts", () => {
	// leave podcast spend absent from the legend while retaining its bar position
	const withoutPodcast = toSpendMeterModel({ ...ACTIVITY, scanSpendCents: 400, chatSpendCents: 100 })
	expect(withoutPodcast.totalCents).toBe(500)
	expect(withoutPodcast.spendSegments.map(({ key, widthPercent }) => [key, widthPercent])).toEqual([
		["scans", 40],
		["podcastEpisodes", 0],
		["chat", 10],
	])
	expect(withoutPodcast.legendSegments.map(({ key }) => key)).toEqual(["scans", "chat"])

	// add the podcast legend as soon as there is spend and cap oversized segments at the bar width
	const withPodcast = toSpendMeterModel({ ...ACTIVITY, scanSpendCents: 1200, podcastEpisodeSpendCents: 1 })
	expect(withPodcast.spendSegments[0]?.widthPercent).toBe(100)
	expect(withPodcast.legendSegments.map(({ key }) => key)).toEqual(["scans", "podcastEpisodes", "chat"])
})

test("a zero budget keeps finite empty segments and the displayed spent state", () => {
	const meter = toSpendMeterModel({ ...ACTIVITY, budgetCents: 0 })
	expect(meter.budgetUsedPercent).toBe(100)
	expect(meter.isUpgradeVisible).toBe(true)
	expect(meter.spendSegments.every(({ widthPercent }) => widthPercent === 0)).toBe(true)
})

// the inspection cutoff's tooltip, list line, and state line, and the spent line that names inspections for a plan that
// has them
test("the inspection cutoff has its heading, its two bullets, and its state line", () => {
	// the tooltip heading and bullets, in the form of the others
	const manualInspections = { kind: "manualInspections" as const, budgetShare: 0.8 }
	expect(`At ${toCutoffClause(manualInspections)}`).toBe("At 80%: check the inspection Budget")
	expect(MONTHLY_BUDGET_CUTOFF_COPY.manualInspections.tooltipLines).toEqual([
		"Scheduled inspections keep running",
		"Manual inspections can go over the Budget",
	])

	// the state line names it
	const monthlyBudgetCutoffs = [manualInspections]
	expect(toSpendMeterStatusLine({ budgetUsedShare: 0.5, monthlyBudgetCutoffs })).toBe(
		"Next at 80%: check the inspection Budget.",
	)

	// the list ends with the spent line that names inspections, and a plan without them keeps its own
	const withInspections = toSpendMeterModel({ ...ACTIVITY, monthlyBudgetCutoffs })
	expect(withInspections.cutoffRows.map(({ line }) => line)).toEqual([
		"Check the inspection Budget",
		"Brews pause until the 1st. Inspections can still run",
	])
	const withoutInspections = toSpendMeterModel({
		...ACTIVITY,
		monthlyBudgetCutoffs: [{ kind: "manualScans", budgetShare: 0.9 }],
	})
	expect(withoutInspections.cutoffRows.at(-1)?.line).toBe("Every brew pauses until the 1st")
})

// an Enterprise user's cutoffs on a $115 budget with the scheduled Inspection cents left, or a premium user's
function toCutoffs(plan: "enterprise" | "premium", scheduledInspectionCentsLeft = 0): MonthlyBudgetCutoff[] {
	return toMonthlyBudgetCutoffs({
		userAccess: { isAdmin: false, plan, budgetOverrideCents: 11500 },
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft,
	})
}

// $23.80 of Inspections are one segment of their own, in the one total, and a month with none keeps three segments
test("a month with inspection spend has an Inspections segment, and one with none keeps three segments", () => {
	// the fourth segment, its legend entry, and the total against the budget
	const inspectionSpend = { ...ACTIVITY, budgetCents: 11500, scanSpendCents: 1000, inspectionSpendCents: 2380 }
	const withInspections = toSpendMeterModel(inspectionSpend)
	expect(withInspections.spendSegments.map(({ key }) => key)).toEqual([
		"scans",
		"podcastEpisodes",
		"chat",
		"inspections",
	])
	const inspectionSegment = withInspections.spendSegments.at(-1)
	expect(inspectionSegment).toMatchObject({ label: "Inspections", cents: 2380, colorClass: "bg-spend-inspection" })
	expect(withInspections.legendSegments.map(({ key }) => key)).toContain("inspections")
	expect(withInspections.totalCents).toBe(3380)
	expect(toSpendAmountLabel(inspectionSpend)).toBe("$33.80 of $115.00")

	// no inspection spend leaves the three segments
	const withoutInspections = toSpendMeterModel({ ...ACTIVITY, scanSpendCents: 1000 })
	expect(withoutInspections.spendSegments.map(({ key }) => key)).toEqual(["scans", "podcastEpisodes", "chat"])
})

// an Inspection's podcast episode and topic video are podcast spend, which the payload keeps apart from the Inspection
test("an Inspection's podcast episode shows in the podcast segment and not in Inspections", () => {
	const meter = toSpendMeterModel({
		...ACTIVITY,
		budgetCents: 11500,
		inspectionSpendCents: 2100,
		podcastEpisodeSpendCents: 240,
	})
	const centsByKey = Object.fromEntries(meter.spendSegments.map(({ key, cents }) => [key, cents]))
	expect(centsByKey).toMatchObject({ podcastEpisodes: 240, inspections: 2100 })
})

// a user who left the Enterprise plan keeps this month's segment, with no inspection cutoff and the brews spent line
test("a user who left the Enterprise plan keeps the segment and loses the inspection lines", () => {
	const meter = toSpendMeterModel({
		...ACTIVITY,
		budgetCents: 11500,
		inspectionSpendCents: 2100,
		monthlyBudgetCutoffs: toCutoffs("premium"),
	})
	expect(meter.spendSegments.at(-1)).toMatchObject({ key: "inspections", cents: 2100 })
	expect(meter.cutoffRows.map(({ line }) => line)).not.toContain("Check the inspection Budget")
	expect(meter.cutoffRows.at(-1)?.line).toBe("Every brew pauses until the 1st")
})

// $24 of scheduled Inspections left on $115 lowers the inspection cutoff into a dashed circle at 79%, with the lowered
// percent in its heading and in the state line
test("a circle the reserve lowers is dashed and its heading and state line show the lowered percent", () => {
	// the inspection cutoff moves to a circle at 79%, which the podcast episodes cutoff at 85% joins
	const loweredCutoffs = toCutoffs("enterprise", 2400)
	const loweredMarker = toCutoffMarkers(loweredCutoffs).find(({ percent }) => percent === 79)
	expect(loweredMarker?.monthlyBudgetCutoffs.map(({ kind }) => kind)).toEqual(["manualInspections", "podcastEpisodes"])
	const loweredState = toCutoffMarkerState({
		monthlyBudgetCutoffs: loweredMarker?.monthlyBudgetCutoffs ?? [],
		budgetUsedShare: 0,
	})
	expect(loweredState.isCutoffMarkerMoving).toBe(true)

	// the heading and the state line at 72% name the lowered percent
	const loweredInspectionCutoff = loweredMarker?.monthlyBudgetCutoffs[0]
	expect(loweredInspectionCutoff && `At ${toCutoffClause(loweredInspectionCutoff)}`).toBe(
		"At 79%: check the inspection Budget",
	)
	expect(toSpendMeterStatusLine({ budgetUsedShare: 0.72, monthlyBudgetCutoffs: loweredCutoffs })).toBe(
		"Next at 79%: check the inspection Budget.",
	)

	// with nothing left to reserve, the cutoff sits at 80% in a circle that is not dashed
	const fixedCutoffs = toCutoffs("enterprise")
	const fixedMarkers = toCutoffMarkers(fixedCutoffs)
	const inspectionMarkers = fixedMarkers.filter(({ monthlyBudgetCutoffs }) =>
		monthlyBudgetCutoffs.some(({ kind }) => kind === "manualInspections"),
	)
	expect(inspectionMarkers.map(({ percent }) => percent)).toEqual([80])
	for (const { monthlyBudgetCutoffs } of inspectionMarkers) {
		expect(toCutoffMarkerState({ monthlyBudgetCutoffs, budgetUsedShare: 0 }).isCutoffMarkerMoving).toBe(false)
	}
})
