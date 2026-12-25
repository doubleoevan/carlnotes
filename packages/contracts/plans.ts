// each billing plan's topic limit, daily topic limit, daily scan limit, monthly spend backstop, monthly budget
// cutoffs, and price

import { z } from "zod"
import type {
	billingIntervals,
	billingProviders,
	billingSubscriptionProviders,
	InspectionKind,
	plans,
	ScheduledInspectionFrequency,
} from "./enums"
import { WEB_BILLING_PROVIDER } from "./enums"

export type Plan = (typeof plans)[number]

// a paid plan is any plan but free. only a paid plan has a billing subscription
export type PaidPlan = Exclude<Plan, "free">
export type BillingInterval = (typeof billingIntervals)[number]
export type BillingProvider = (typeof billingProviders)[number]
export type BillingSubscriptionProvider = (typeof billingSubscriptionProviders)[number]

// a limit that differs by how the subscription bills. reading one means naming a billing interval
type BillingIntervalLimit = Record<BillingInterval, number>

// the kinds of spend that stop at a monthly budget cutoff. full podcast episodes turn short and daily scans turn weekly
export const monthlyBudgetCutoffKinds = [
	"spokenQuestions",
	"fullPodcastEpisodes",
	"podcastEpisodes",
	"dailyScans",
	"manualInspections",
	"manualScans",
] as const
export type MonthlyBudgetCutoffKind = (typeof monthlyBudgetCutoffKinds)[number]

// one cutoff: the kind of spend that stops, the share of the monthly budget it stops at, and whether the reserve for
// scheduled Inspections lowered it below the plan's share, which only a manual Inspections cutoff is
export const monthlyBudgetCutoff = z.object({
	kind: z.enum(monthlyBudgetCutoffKinds),
	budgetShare: z.number(),
	isLowered: z.boolean().optional(),
})

export type MonthlyBudgetCutoff = z.infer<typeof monthlyBudgetCutoff>

// a plan's fixed cutoff shares
type MonthlyBudgetCutoffShares = Record<Exclude<MonthlyBudgetCutoffKind, "dailyScans">, number | null>

type PlanConfig = {
	// a higher rank inherits every capability of the plans below it. free is 0, enterprise is highest
	rank: number
	topicLimit: number
	// how many members one of their leader teams may hold, null for unlimited. the best plan among a team's leaders wins
	teamMemberLimit: number | null
	// how many people one of their invite links lets in before it is exhausted
	linkInviteMaxUses: number
	// the daily invite-limit base, scaled by account age and reputation before it applies
	inviteLimit: number
	// how many image regenerations the user may run in a UTC month, across topic, podcast episode, Topic Post, and
	// film images
	imageRegenerationLimit: number
	// unique chapter picture animations funded in a UTC month
	monthlyFilmAnimationLimit: number
	// how many Topic Post Discussion regenerations the person may run in a UTC month
	discussionRegenerationLimit: number
	// how many images one Topic Post's body may hold, and the most bytes one body image file may hold
	topicPostBodyImageLimit: number
	topicPostBodyImageBytes: number
	// how many of those topics may run on a daily frequency, which is what actually decides the monthly spend
	dailyTopicLimit: BillingIntervalLimit
	dailyScanLimit: BillingIntervalLimit
	// how many repositories the user's inspection Topics may name, 0 where the plan has no inspections
	repositoryLimit: number
	// receiving capabilities are separate from the shared runaway-agent ceiling
	canEmailCarl: boolean
	canUseAiAgentApiKeys: boolean
	// the monthly spend backstop in cents. a limit on our cost to serve the user, not the user's price
	monthlyBudgetCents: number
	// the share of the monthly budget at which each kind of spend stops, or null where the plan never has that kind of
	// spend. the daily scans cutoff moves with the month, so the plan sets no share for it
	monthlyBudgetCutoffShares: MonthlyBudgetCutoffShares
	priceMonthlyCents: number
	priceYearlyCents: number
}

// the "remaining" count an admin sees for a quota they bypass
export const ADMIN_QUOTA = 999

// one megabyte in bytes, for a plan's file sizes
const MEGABYTE = 1024 * 1024

// an admin's monthly spend backstop in cents
export const ADMIN_BUDGET_CENTS = 100_000

// what one scan costs on average, in cents
export const SCAN_COST_CENTS = 10

// yearly is a flat 10x monthly on every plan, two months free, computed here
const YEARLY_MONTHS = 10
const MONTHLY_PRICE_CENTS = {
	free: 0,
	plus: 2000,
	premium: 4000,
	enterprise: 29900,
	enterpriseGrowth: 79900,
	enterpriseScale: 199900,
} as const satisfies Record<Plan, number>

// each plan's name as customer copy shows it
export const PLAN_NAMES = {
	free: "Free",
	plus: "Plus",
	premium: "Premium",
	enterprise: "Enterprise",
	enterpriseGrowth: "Enterprise Growth",
	enterpriseScale: "Enterprise Scale",
} as const satisfies Record<Plan, string>

/**
 * Returns a plan's name as customer copy shows it, or "Unknown" for a plan this release does not know.
 */
export function toPlanName(plan: string): string {
	return Object.hasOwn(PLAN_NAMES, plan) ? PLAN_NAMES[plan as Plan] : "Unknown"
}

// $40 a month, $400 a year. Enterprise keeps every limit of it
const PREMIUM_PLAN = {
	rank: 2,
	topicLimit: 25,
	teamMemberLimit: null,
	linkInviteMaxUses: 250,
	inviteLimit: 50,
	imageRegenerationLimit: 30,
	monthlyFilmAnimationLimit: 7,
	discussionRegenerationLimit: 20,
	topicPostBodyImageLimit: 40,
	topicPostBodyImageBytes: 10 * MEGABYTE,
	dailyTopicLimit: { monthly: 6, yearly: 7 },
	dailyScanLimit: { monthly: 30, yearly: 40 },
	repositoryLimit: 0,
	canEmailCarl: true,
	canUseAiAgentApiKeys: true,
	monthlyBudgetCents: 3500,
	monthlyBudgetCutoffShares: {
		spokenQuestions: 0.5,
		fullPodcastEpisodes: 0.7,
		podcastEpisodes: 0.85,
		manualInspections: null,
		manualScans: 0.9,
	},
	priceMonthlyCents: MONTHLY_PRICE_CENTS.premium,
	priceYearlyCents: MONTHLY_PRICE_CENTS.premium * YEARLY_MONTHS,
} as const satisfies PlanConfig

// the yearly billing interval has higher limits because it can't include metered overage.

// Payer is orthogonal to plan rank. All three tiers inherit Premium.
export type InspectionPayer = "platform" | "customer"
export type EnterprisePlan = Extract<Plan, `enterprise${string}`>
export type InspectionFrequency = ScheduledInspectionFrequency | "push"
export const INSPECTION_FREQUENCY = {
	enterprise: { performance: "monthly", quality: "monthly", security: "monthly", upgrades: "weekly" },
	enterpriseGrowth: { performance: "weekly", quality: "weekly", security: "weekly", upgrades: "weekly" },
	enterpriseScale: { performance: "weekly", quality: "weekly", security: "weekly", upgrades: "weekly" },
} as const satisfies Record<EnterprisePlan, Record<InspectionKind, ScheduledInspectionFrequency>>

/**
 * Returns whether an owner's inspection Topics may start on each push: on Enterprise Scale or for an admin who tests
 * it, with the GitHub App installed.
 */
export function canStartInspectionsOnPush(
	plan: Plan | "unknown",
	hasInstallation: boolean,
	isOwnerAdmin = false,
): boolean {
	return (plan === "enterpriseScale" || isOwnerAdmin) && hasInstallation
}

/**
 * Returns the frequency an inspection Topic runs at, from its owner's plan even when a teammate opens the editor, and
 * from the saved choice: a saved push where the plan and the GitHub App allow it, a saved monthly choice always, and a
 * saved weekly choice, or a push they do not allow, weekly where the plan allows it and monthly where it does not. A
 * plan without inspections reads the Enterprise plan's frequencies.
 */
export function inspectionOwnerFrequency(
	plan: Plan | "unknown",
	inspectionKind: InspectionKind,
	hasInstallation: boolean,
	scheduledFrequency?: ScheduledInspectionFrequency | null,
	isOwnerAdmin = false,
): InspectionFrequency {
	// the plan's frequency, and a saved push or monthly choice that holds as it is
	const planFrequency = INSPECTION_FREQUENCY[isEnterprisePlan(plan) ? plan : "enterprise"][inspectionKind]
	const isSavedPushAllowed =
		scheduledFrequency === "push" && canStartInspectionsOnPush(plan, hasInstallation, isOwnerAdmin)
	if (isSavedPushAllowed || scheduledFrequency === "monthly") {
		return scheduledFrequency
	}

	// a saved weekly choice, or a push the plan or the GitHub App does not allow, as the plan allows
	if (scheduledFrequency === "weekly" || scheduledFrequency === "push") {
		return planFrequency === "monthly" ? "monthly" : "weekly"
	}
	return planFrequency
}

/**
 * Returns whether the owner's plan allows a weekly schedule of a kind: one it runs weekly or on a push.
 */
export function canScheduleWeeklyInspections(
	plan: Plan | "unknown",
	inspectionKind: InspectionKind,
	hasInstallation: boolean,
): boolean {
	return inspectionOwnerFrequency(plan, inspectionKind, hasInstallation) !== "monthly"
}

/** Whether a plan includes paid repository inspections. */
export function isEnterprisePlan(plan: Plan | "unknown"): plan is EnterprisePlan {
	return Object.hasOwn(INSPECTION_FREQUENCY, plan)
}

const OWN_KEY_MONTHLY_CENTS = {
	enterprise: 14900,
	enterpriseGrowth: 39900,
	enterpriseScale: 99900,
} as const satisfies Record<EnterprisePlan, number>

/** Return the catalog amount for one billing period with the owner's model account. */
export function ownKeyPriceCents(plan: EnterprisePlan, interval: BillingInterval): number {
	return OWN_KEY_MONTHLY_CENTS[plan] * (interval === "yearly" ? YEARLY_MONTHS : 1)
}

// both payment methods and billing intervals share the tier's monthly coffee fund
function enterpriseConfig({
	tier,
	rank,
	repositoryLimit,
	monthlyBudgetCents,
}: Pick<PlanConfig, "rank" | "repositoryLimit" | "monthlyBudgetCents"> & { tier: EnterprisePlan }): PlanConfig {
	return {
		...PREMIUM_PLAN,
		rank,
		repositoryLimit,
		monthlyBudgetCents,
		monthlyBudgetCutoffShares: { ...PREMIUM_PLAN.monthlyBudgetCutoffShares, manualInspections: 0.8 },
		priceMonthlyCents: MONTHLY_PRICE_CENTS[tier],
		priceYearlyCents: MONTHLY_PRICE_CENTS[tier] * YEARLY_MONTHS,
	}
}

export const PLANS = {
	// $0, has low limits to offset the cost
	free: {
		rank: 0,
		topicLimit: 1,
		teamMemberLimit: 15,
		linkInviteMaxUses: 25,
		inviteLimit: 30,
		imageRegenerationLimit: 2,
		monthlyFilmAnimationLimit: 1,
		discussionRegenerationLimit: 2,
		topicPostBodyImageLimit: 5,
		topicPostBodyImageBytes: 5 * MEGABYTE,
		dailyTopicLimit: { monthly: 1, yearly: 1 },
		dailyScanLimit: { monthly: 5, yearly: 5 },
		repositoryLimit: 0,
		canEmailCarl: false,
		canUseAiAgentApiKeys: false,
		monthlyBudgetCents: 200,
		monthlyBudgetCutoffShares: {
			spokenQuestions: 0.15,
			fullPodcastEpisodes: null,
			podcastEpisodes: 0.2,
			manualInspections: null,
			manualScans: 0.9,
		},
		priceMonthlyCents: MONTHLY_PRICE_CENTS.free,
		priceYearlyCents: MONTHLY_PRICE_CENTS.free * YEARLY_MONTHS,
	},
	// $20 a month, $200 a year
	plus: {
		rank: 1,
		topicLimit: 10,
		teamMemberLimit: null,
		linkInviteMaxUses: 100,
		inviteLimit: 30,
		imageRegenerationLimit: 15,
		monthlyFilmAnimationLimit: 3,
		discussionRegenerationLimit: 10,
		topicPostBodyImageLimit: 20,
		topicPostBodyImageBytes: 10 * MEGABYTE,
		dailyTopicLimit: { monthly: 3, yearly: 4 },
		dailyScanLimit: { monthly: 15, yearly: 20 },
		repositoryLimit: 0,
		canEmailCarl: true,
		canUseAiAgentApiKeys: false,
		monthlyBudgetCents: 1500,
		monthlyBudgetCutoffShares: {
			spokenQuestions: 0.4,
			fullPodcastEpisodes: 0.6,
			podcastEpisodes: 0.75,
			manualInspections: null,
			manualScans: 0.9,
		},
		priceMonthlyCents: MONTHLY_PRICE_CENTS.plus,
		priceYearlyCents: MONTHLY_PRICE_CENTS.plus * YEARLY_MONTHS,
	},
	premium: PREMIUM_PLAN,
	enterprise: enterpriseConfig({ tier: "enterprise", rank: 3, repositoryLimit: 1, monthlyBudgetCents: 25_000 }),
	enterpriseGrowth: enterpriseConfig({
		tier: "enterpriseGrowth",
		rank: 4,
		repositoryLimit: 3,
		monthlyBudgetCents: 65_000,
	}),
	enterpriseScale: enterpriseConfig({
		tier: "enterpriseScale",
		rank: 5,
		repositoryLimit: 10,
		monthlyBudgetCents: 160_000,
	}),
} as const satisfies Record<Plan, PlanConfig>

// the most bytes any plan lets one body image file hold, which an upload's body limit allows before the plan is read
export const MAX_TOPIC_POST_BODY_IMAGE_BYTES = Math.max(
	...Object.values(PLANS).map((planConfig) => planConfig.topicPostBodyImageBytes),
)

// the path and the labels that lead to a purchase
export const PLANS_PATH = "/plans"
export const PURCHASE_COPY = {
	upgrade: "Upgrade",
	managePlan: "Manage plan",
	seePlans: "See plans",
	pickUpMoreCoffee: "Pick up more coffee",
	pickUpSomeCoffee: "Pick up some coffee.",
	switchPlan: "Switch plan",
	manageInAppStore: "Manage in the App Store",
	manageInGooglePlay: "Manage in Google Play",
	restorePurchases: "Restore purchases",
} as const

// the parts of a billing subscription that decide whether a scan past the daily limit can be billed. a free user has
// no provider
export type OverageBillingAccess = {
	provider: BillingSubscriptionProvider | null
	billingInterval: BillingInterval
	hasPaymentMethod: boolean
}

/**
 * Whether a scan past the daily limit bills as metered overage: only a monthly web subscription with a card does.
 */
export function isOverageBillable({ provider, billingInterval, hasPaymentMethod }: OverageBillingAccess): boolean {
	return provider === WEB_BILLING_PROVIDER && billingInterval === "monthly" && hasPaymentMethod
}

// a user's authority and entitlement inputs, read together
// isAdminBlocked says an admin blocked the user from reactions and comments everywhere
export type UserAccess = {
	isAdmin: boolean
	plan: Plan
	budgetOverrideCents: number | null
	freeTopicLimit?: number
	isAdminBlocked?: boolean
}

/**
 * Whether a user may own an inspection Topic: an admin, or a user whose plan has a repository limit above 0. The gate
 * asks it on the server, and the New Topic dialog asks it of the session to show the "Inspection" choice.
 */
export function canOwnInspectionTopics({ isAdmin, plan }: Pick<UserAccess, "isAdmin" | "plan">): boolean {
	return isAdmin || PLANS[plan].repositoryLimit > 0
}

/**
 * Returns the account's Topic allowance, preserving its grandfathered Free slots.
 */
export function userTopicLimit({ plan, freeTopicLimit }: Pick<UserAccess, "plan" | "freeTopicLimit">): number {
	return plan === "free" ? (freeTopicLimit ?? PLANS.free.topicLimit) : PLANS[plan].topicLimit
}

/**
 * The user's monthly budget in cents: their override, otherwise the admin backstop, otherwise the plan's.
 */
export function userBudgetCents({ isAdmin, plan, budgetOverrideCents }: UserAccess): number {
	// an override is deliberate, so it wins even for an admin. that is the only way to guarantee a limit
	return budgetOverrideCents ?? (isAdmin ? ADMIN_BUDGET_CENTS : PLANS[plan].monthlyBudgetCents)
}

/**
 * Returns a dollar amount in whole cents, rounded the same way for every spend sum and budget comparison.
 */
export function toCentsFromDollars(dollars: number): number {
	return Math.round(dollars * 100)
}

/**
 * Returns the user's monthly budget cutoffs, lowest share first, with the daily scans cutoff where the rest of the
 * budget only covers the daily scans left this month. An admin with no budget override has no cutoffs.
 */
export function toMonthlyBudgetCutoffs({
	userAccess,
	dailyScanCentsLeft,
	scheduledInspectionCentsLeft,
}: {
	userAccess: UserAccess
	dailyScanCentsLeft: number
	scheduledInspectionCentsLeft: number
}): MonthlyBudgetCutoff[] {
	// an admin with no override spends against the admin backstop alone, and a user with no budget has no cutoffs
	const budgetCents = userBudgetCents(userAccess)
	if ((userAccess.isAdmin && userAccess.budgetOverrideCents === null) || budgetCents <= 0) {
		return []
	}

	// the daily scans cutoff, which a user with no daily scans left this month does not have
	const dailyScansBudgetShare = dailyScanCentsLeft > 0 ? Math.max(0, 1 - dailyScanCentsLeft / budgetCents) : null

	// the manual Inspections cutoff moves down to keep the scheduled Inspections left this month paid for, and never
	// below zero
	const planBudgetShares = PLANS[userAccess.plan].monthlyBudgetCutoffShares
	const scheduledInspectionsBudgetShare = Math.max(0, 1 - scheduledInspectionCentsLeft / budgetCents)
	const toReservedShare = (budgetShare: number | null): number | null =>
		budgetShare === null ? null : Math.min(budgetShare, scheduledInspectionsBudgetShare)

	// every cutoff the plan has, lowest share first, each the reserve moved down marked lowered
	const budgetShares = {
		...planBudgetShares,
		dailyScans: dailyScansBudgetShare,
		manualInspections: toReservedShare(planBudgetShares.manualInspections),
	}
	return monthlyBudgetCutoffKinds
		.flatMap((kind): MonthlyBudgetCutoff[] => {
			// leave out a cutoff the plan does not have
			const budgetShare = budgetShares[kind]
			if (budgetShare === null) {
				return []
			}
			// mark the manual Inspections cutoff if the reserve moved it below the plan's share
			const planBudgetShare = kind === "manualInspections" ? planBudgetShares[kind] : null
			const isLowered = planBudgetShare !== null && budgetShare < planBudgetShare
			return [isLowered ? { kind, budgetShare, isLowered } : { kind, budgetShare }]
		})
		.sort((cutoff, otherCutoff) => cutoff.budgetShare - otherCutoff.budgetShare)
}

/**
 * Returns the mean of recent costs in dollars as cents, or null if there are none. A stored cost holds six decimals of
 * a dollar, so the mean is rounded to four decimals of a cent, which keeps a float's last digit from rounding a whole
 * cent or an estimate step up.
 */
export function toMeanCostCents(recentCostDollars: number[]): number | null {
	// no recent costs have no mean
	if (recentCostDollars.length === 0) {
		return null
	}
	const totalDollars = recentCostDollars.reduce((sum, dollars) => sum + dollars, 0)
	return Number(((totalDollars / recentCostDollars.length) * 100).toFixed(4))
}

/** Checkout choices are identified exclusively by the configured tier, payer and interval. */
export function matchesCheckoutOption(
	option: { plan: Plan; payer?: InspectionPayer; billingInterval: BillingInterval },
	plan: Plan,
	payer: InspectionPayer,
	interval: BillingInterval,
): boolean {
	return option.plan === plan && (option.payer ?? "platform") === payer && option.billingInterval === interval
}
