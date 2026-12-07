import type { MonthlySpend } from "@carlnotes/contracts/activity"
import { CHAT_NAME } from "@carlnotes/contracts/chat"
import type { MonthlyBudgetCutoff } from "@carlnotes/contracts/plans"
import { PODCAST_NAME } from "@carlnotes/contracts/podcastEpisodes"
import { toCentsLabel, toSharePercent, toSharePercentLabel } from "./labels"
import { MONTHLY_BUDGET_CUTOFF_COPY, toCutoffListLine, toSpentBudgetListLine } from "./monthlyBudgetCutoffCopy"

// messages for each percentage of the budget spent, lowest threshold last so the first match wins. a budget with
// cutoffs names its next cutoff instead, until every cutoff is passed
const BUDGET_MESSAGES = [
	{ budgetUsedPercent: 100, line: "Dry until the 1st. Carl is still reading. He just can't file notes." },
	{ budgetUsedPercent: 90, line: "Nearly out." },
	{ budgetUsedPercent: 60, line: "Getting low." },
	{ budgetUsedPercent: 0, line: "Full pot." },
] as const

// how close two cutoffs may sit, in percentage points, before they share one circle, so no circles overlap on a phone
const MIN_CIRCLE_GAP_PERCENT = 9

// one circle on the bar: where it sits, and the cutoffs it marks, lowest first
export type CutoffMarker = { percent: number; monthlyBudgetCutoffs: MonthlyBudgetCutoff[] }

// the share of the monthly budget spent, and the cutoffs it is measured against, lowest share first
export type CutoffProgress = { budgetUsedShare: number; monthlyBudgetCutoffs: MonthlyBudgetCutoff[] }

// one ordered spend segment and the shared meter's amounts, legend, and visibility
type SpendSegment = {
	key: string
	colorClass: string
	label: string
	cents: number
	widthPercent: number
}
export type SpendMeterModel = {
	// the total spent, and its raw share and rounded percentage of the budget
	totalCents: number
	budgetUsedShare: number
	budgetUsedPercent: number
	// whether the budget has cutoffs, and whether the upgrade link shows
	hasMonthlyBudgetCutoffs: boolean
	isUpgradeVisible: boolean
	// the bar's segments, the legend's segments, and the cutoff list's rows
	spendSegments: SpendSegment[]
	legendSegments: SpendSegment[]
	cutoffRows: { key: string; budgetShare: number; line: string }[]
}

/**
 * Returns the month's spend against the monthly budget, such as "$0.43 of $2.00".
 */
export function toSpendAmountLabel(monthlySpend: MonthlySpend): string {
	return `${toCentsLabel(toTotalSpendCents(monthlySpend))} of ${toCentsLabel(monthlySpend.budgetCents)}`
}

// the month's spend across every segment
function toTotalSpendCents({
	scanSpendCents,
	chatSpendCents,
	podcastEpisodeSpendCents,
	inspectionSpendCents,
}: MonthlySpend): number {
	return scanSpendCents + chatSpendCents + podcastEpisodeSpendCents + inspectionSpendCents
}

/**
 * Returns the amounts, ordered segments, and visibility rules both budget meters render.
 */
export function toSpendMeterModel(monthlySpend: MonthlySpend): SpendMeterModel {
	// calculate the raw share and the rounded percentage shown beside the upgrade link
	const { scanSpendCents, chatSpendCents, podcastEpisodeSpendCents, inspectionSpendCents } = monthlySpend
	const { budgetCents, monthlyBudgetCutoffs } = monthlySpend
	const totalCents = toTotalSpendCents(monthlySpend)
	const budgetUsedShare = budgetCents > 0 ? totalCents / budgetCents : 1
	const budgetUsedPercent = toSharePercent(Math.min(1, budgetUsedShare))

	// order the spend segments and clamp their widths to the budget. the inspections segment shows only in a month
	// with inspection spend
	const spendSegments = [
		{ key: "scans", colorClass: "bg-primary", label: "Brews", cents: scanSpendCents },
		{
			key: "podcastEpisodes",
			colorClass: "bg-spend-podcast-episode",
			label: PODCAST_NAME,
			cents: podcastEpisodeSpendCents,
		},
		{ key: "chat", colorClass: "bg-spend-chat", label: CHAT_NAME, cents: chatSpendCents },
		{ key: "inspections", colorClass: "bg-spend-inspection", label: "Inspections", cents: inspectionSpendCents },
	]
		.filter(({ key, cents }) => key !== "inspections" || cents > 0)
		.map((segment) => ({
			...segment,
			widthPercent: budgetCents > 0 ? Math.min(100, (segment.cents / budgetCents) * 100) : 0,
		}))

	return {
		totalCents,
		budgetUsedShare,
		budgetUsedPercent,
		hasMonthlyBudgetCutoffs: monthlyBudgetCutoffs.length > 0,
		isUpgradeVisible: budgetUsedPercent >= 100,
		spendSegments,
		legendSegments: spendSegments.filter(({ key, cents }) => key !== "podcastEpisodes" || cents > 0),
		cutoffRows: toCutoffRows(monthlyBudgetCutoffs),
	}
}

// list the budget cutoffs in order, with the spent budget last. only a plan with inspections has the manual
// inspections cutoff, so its spent line names inspections
function toCutoffRows(monthlyBudgetCutoffs: MonthlyBudgetCutoff[]): SpendMeterModel["cutoffRows"] {
	const hasInspections = monthlyBudgetCutoffs.some((cutoff) => cutoff.kind === "manualInspections")
	return [
		...monthlyBudgetCutoffs.map((cutoff) => ({
			key: cutoff.kind,
			budgetShare: cutoff.budgetShare,
			line: toCutoffListLine(cutoff.kind),
		})),
		{ key: "spent", budgetShare: 1, line: toSpentBudgetListLine(hasInspections) },
	]
}

/**
 * Returns the shared passed and moving states for a budget checkpoint. A circle moves if it marks the daily scans
 * cutoff alone, or a cutoff that the reserve for scheduled Inspections lowered.
 */
export function toCutoffMarkerState({ monthlyBudgetCutoffs, budgetUsedShare }: CutoffProgress): {
	isCutoffMarkerPassed: boolean
	isCutoffMarkerMoving: boolean
} {
	return {
		isCutoffMarkerPassed: budgetUsedShare >= (monthlyBudgetCutoffs[0]?.budgetShare ?? 1),
		isCutoffMarkerMoving:
			monthlyBudgetCutoffs.every((cutoff) => cutoff.kind === "dailyScans") ||
			monthlyBudgetCutoffs.some((cutoff) => cutoff.isLowered === true),
	}
}

/**
 * Returns the circles that mark the cutoffs on the bar, lowest first. A cutoff that sits closer than
 * MIN_CIRCLE_GAP_PERCENT to the circle before it shares that circle.
 */
export function toCutoffMarkers(monthlyBudgetCutoffs: MonthlyBudgetCutoff[]): CutoffMarker[] {
	// group the cutoffs by their budget share, then name each group's cutoffs
	const meterMarkerGroups = toMeterMarkerGroups(monthlyBudgetCutoffs, (cutoff) => cutoff.budgetShare)
	return meterMarkerGroups.map(({ percent, items }) => ({ percent, monthlyBudgetCutoffs: items }))
}

// one circle on a meter's bar: where it sits, and the items it marks, lowest first
export type MeterMarkerGroup<Item> = { percent: number; items: Item[] }

/**
 * Groups the items that a meter marks into circles by each item's share of the bar, in the items' order. An item that
 * sits closer than MIN_CIRCLE_GAP_PERCENT to the circle before it shares that circle.
 */
export function toMeterMarkerGroups<Item>(items: Item[], toShare: (item: Item) => number): MeterMarkerGroup<Item>[] {
	const meterMarkerGroups: MeterMarkerGroup<Item>[] = []
	for (const item of items) {
		// join the circle before it if the two would overlap, or start a circle of its own
		const percent = toSharePercent(toShare(item))
		const previousMeterMarkerGroup = meterMarkerGroups.at(-1)
		if (previousMeterMarkerGroup && percent - previousMeterMarkerGroup.percent < MIN_CIRCLE_GAP_PERCENT) {
			previousMeterMarkerGroup.items.push(item)
		} else {
			meterMarkerGroups.push({ percent, items: [item] })
		}
	}

	// return the circles in the items' order
	return meterMarkerGroups
}

/**
 * Returns the status line under the bar: the spent line at 100%, the next cutoff while one is ahead, and otherwise the
 * message for the share spent.
 */
export function toSpendMeterStatusLine({ budgetUsedShare, monthlyBudgetCutoffs }: CutoffProgress): string {
	// the next cutoff, if the budget is not spent and one is still ahead
	const nextMonthlyBudgetCutoff = monthlyBudgetCutoffs.find((cutoff) => budgetUsedShare < cutoff.budgetShare)
	if (budgetUsedShare < 1 && nextMonthlyBudgetCutoff) {
		return `Next at ${toCutoffClause(nextMonthlyBudgetCutoff)}.`
	}

	// the message for the share spent
	const budgetUsedPercent = toSharePercent(Math.min(1, budgetUsedShare))
	const budgetMessage =
		BUDGET_MESSAGES.find((message) => budgetUsedPercent >= message.budgetUsedPercent) ?? BUDGET_MESSAGES[0]
	return budgetMessage.line
}

/**
 * Formats a monthly budget cutoff as a percentage and its explanation.
 */
export function toCutoffClause(monthlyBudgetCutoff: MonthlyBudgetCutoff): string {
	const { line } = MONTHLY_BUDGET_CUTOFF_COPY[monthlyBudgetCutoff.kind]
	return `${toSharePercentLabel(monthlyBudgetCutoff.budgetShare)}: ${line.charAt(0).toLowerCase()}${line.slice(1)}`
}
