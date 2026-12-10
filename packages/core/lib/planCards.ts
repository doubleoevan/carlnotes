// the plan cards' rules: which plan the user is on, which badge displays on the plans page cards, the line under the
// plans page heading, each plan's card lines, and the monthly scan estimate

import { isPaidPlan } from "@carlnotes/contracts/enums"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspectionKinds"
import {
	type BillingInterval,
	type EnterprisePlan,
	INSPECTION_FREQUENCY,
	isEnterprisePlan,
	PLANS,
	type Plan,
	type PlannedInspectionKind,
	SCAN_COST_CENTS,
	userTopicLimit,
} from "@carlnotes/contracts/plans"
import { SHARED_COMMENT_SLOTS } from "@carlnotes/contracts/social"
import { toCountLabel } from "@carlnotes/contracts/text"
import { toBrewsWord, toWholeDollarLabel } from "./labels"

// the recommended plan that a signed-out visitor sees highlighted
export const RECOMMENDED_PLAN: Plan = "plus"

// the line under the plans page heading where a plan can be bought, and where the cards only compare the plans
export const PLANS_SUBTITLE = "Carl turns caffeine into notes. Choose how much coffee to buy him."
export const READ_ONLY_PLANS_SUBTITLE = "Carl turns caffeine into notes. These are the plans and what each one pours."

/**
 * Whether a plans page plan card matches the plan and billing interval the user is on
 */
export function isUsersPlan(
	plan: Plan,
	signedInPlan: Plan | null,
	billingInterval: BillingInterval,
	subscribedInterval: BillingInterval | null,
): boolean {
	return plan === signedInPlan && (plan === "free" || billingInterval === subscribedInterval)
}

// the plans page plan card's top-edge badge
export function toPlanBadge(isCurrentPlan: boolean, signedInPlan: Plan | null, isHighlighted: boolean): string | null {
	if (isCurrentPlan) {
		return "Current plan"
	}
	return signedInPlan === null && isHighlighted ? "Recommended" : null
}

/**
 * Returns about how many scans a monthly budget buys, rounded up to the next ten.
 */
export function toMonthlyScanEstimate(monthlyBudgetCents: number): number {
	return Math.ceil(monthlyBudgetCents / SCAN_COST_CENTS / 10) * 10
}

// one line of a plan card, and whether it is raised on the yearly interval
export type PlanCardLine = { label: string; isRaised?: boolean; isBold?: boolean }

// what a plan card's lines read: the interval shown and the user's grandfathered Free topic slots
type PlanCardLineOptions = { plan: Plan; isYearly: boolean; freeTopicLimit?: number | null }

// the podcast line, by whether the plan gets full podcast episodes
const PODCAST_QUOTA_LABELS = {
	full: "Full podcasts for every brew",
	short: "Short podcast for latest brew only",
} as const

// Planned kinds remain visible without offering unimplemented inspection actions.
export const plannedInspectionNames = {
	...INSPECTION_KIND_NAMES,
	security: "Security",
} as const
const inspectionFrequencyLabels = {
	monthly: "monthly",
	weekly: "weekly",
	push: "on every push to the default branch",
} as const
export const plannedInspectionKinds: PlannedInspectionKind[] = ["performance", "security", "upgrades", "quality"]

// show the available choices on both the plan cards and the budget table
function inspectionScheduleLabel(plan: EnterprisePlan, inspectionKind: PlannedInspectionKind): string {
	const frequency = INSPECTION_FREQUENCY[plan][inspectionKind]
	return frequency === "weekly" && inspectionKind !== "security"
		? "monthly or weekly"
		: inspectionFrequencyLabels[frequency]
}

// Share the schedule with Feature windows without parsing the card's display text.
export function toInspectionFrequencyLabel(plan: Plan, inspectionKind: PlannedInspectionKind): string {
	if (!isEnterprisePlan(plan)) {
		return "—"
	}
	return inspectionScheduleLabel(plan, inspectionKind) + inspectionAvailabilitySuffix(inspectionKind)
}

function inspectionAvailabilitySuffix(inspectionKind: PlannedInspectionKind): string {
	// Pausing new runs does not change which inspection kinds have shipped.
	return Object.hasOwn(INSPECTION_KIND_NAMES, inspectionKind) ? "" : " (soon)"
}

function toInspectionPlanLine(plan: Plan, inspectionKind: PlannedInspectionKind): string {
	if (!isEnterprisePlan(plan)) {
		return ""
	}

	// Put the schedule first, including Scale's default-branch push trigger.
	const frequency = INSPECTION_FREQUENCY[plan][inspectionKind]
	const label = inspectionScheduleLabel(plan, inspectionKind)
	const frequencyLabel = label.charAt(0).toUpperCase() + label.slice(1) + (frequency === "push" ? " ·" : "")
	return `${frequencyLabel} ${plannedInspectionNames[inspectionKind].toLowerCase()} inspections${inspectionAvailabilitySuffix(inspectionKind)}`
}

function toInspectionPlanLines({ plan }: PlanCardLineOptions): PlanCardLine[] {
	const count = PLANS[plan].repositoryLimit
	return [
		{ label: "Health Code Inspections" },
		toMonthlyBudgetLine(plan),
		{ label: count === 1 ? "1 repo, public or private" : `Up to ${count} repos, public or private` },
		...plannedInspectionKinds.map((inspectionKind) => ({ label: toInspectionPlanLine(plan, inspectionKind) })),
		{ label: "Carl learns your codebase over time" },
		{ label: "Use your own Anthropic, OpenAI, Bedrock or Vertex key" },
	]
}

// each plan's card lines. free, plus, and premium list the brew lines, and Enterprise lists its own
const PLAN_CARD_LINES: Record<Plan, (options: PlanCardLineOptions) => PlanCardLine[]> = {
	free: toBrewPlanCardLines,
	plus: toBrewPlanCardLines,
	premium: toBrewPlanCardLines,
	enterprise: toInspectionPlanLines,
	enterpriseGrowth: toInspectionPlanLines,
	enterpriseScale: toInspectionPlanLines,
}

/**
 * Returns a plan card's lines in order, from the plan's own list.
 */
export function toPlanCardLines(options: PlanCardLineOptions): PlanCardLine[] {
	return PLAN_CARD_LINES[options.plan](options)
}

// the lines that the free, plus, and premium cards list
function toBrewPlanCardLines({ plan, isYearly, freeTopicLimit }: PlanCardLineOptions): PlanCardLine[] {
	// the interval's limits, and the scans the monthly budget buys
	const config = PLANS[plan]
	const interval = isYearly ? "yearly" : "monthly"
	const dailyTopicLimit = config.dailyTopicLimit[interval]
	const dailyScanLimit = config.dailyScanLimit[interval]
	const monthlyScanEstimate = toMonthlyScanEstimate(config.monthlyBudgetCents)
	const isPaid = isPaidPlan(plan)
	return [
		{ label: toCountLabel(userTopicLimit({ plan, freeTopicLimit: freeTopicLimit ?? undefined }), "topic") },
		toMonthlyBudgetLine(plan),
		{ label: `About ${monthlyScanEstimate} ${toBrewsWord(monthlyScanEstimate)} a month` },
		{ label: "Send AI chats to Carl to read for your topics" },
		...(config.canEmailCarl ? [{ label: "Send emails to Carl to read for your topics" }] : []),
		{
			label: `${dailyTopicLimit} daily ${toBrewsWord(dailyTopicLimit)}`,
			isRaised: isYearly && config.dailyTopicLimit.yearly > config.dailyTopicLimit.monthly,
		},
		{
			label: `${dailyScanLimit} craft ${toBrewsWord(dailyScanLimit)} a day`,
			isRaised: isYearly && config.dailyScanLimit.yearly > config.dailyScanLimit.monthly,
		},
		{ label: PODCAST_QUOTA_LABELS[isPaid ? "full" : "short"] },
		{ label: `${config.imageRegenerationLimit} image regenerations a month` },
		{ label: `${isPaid ? SHARED_COMMENT_SLOTS.full : SHARED_COMMENT_SLOTS.short} hot takes per podcast episode` },
	]
}

// the monthly budget line, built from the plan's catalog budget
function toMonthlyBudgetLine(plan: Plan): PlanCardLine {
	return { label: `${toWholeDollarLabel(PLANS[plan].monthlyBudgetCents)} coffee fund a month`, isBold: true }
}
