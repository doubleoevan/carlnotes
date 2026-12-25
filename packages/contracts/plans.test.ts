// plan catalog tests: rank ordering, limit inheritance across the tiers, the billing interval invariants, the
// monthly budget cutoffs, the cents conversions, and which subscriptions bill overage

import { expect, test } from "bun:test"
import { billingIntervals, plans, WEB_BILLING_PROVIDER } from "./enums"
import {
	canScheduleWeeklyInspections,
	canStartInspectionsOnPush,
	inspectionOwnerFrequency,
	isOverageBillable,
	MAX_TOPIC_POST_BODY_IMAGE_BYTES,
	type MonthlyBudgetCutoff,
	monthlyBudgetCutoffKinds,
	PLAN_NAMES,
	PLANS,
	type Plan,
	toCentsFromDollars,
	toMeanCostCents,
	toMonthlyBudgetCutoffs,
	userBudgetCents,
	userTopicLimit,
} from "./plans"

// each higher-ranked plan raises every numeric limit and cost over the plan below it
test("a higher-rank plan's limits are at least those of every lower-rank plan", () => {
	// the plans in rank order, each with the plan below it
	const rankedPlans = [...plans].sort((plan, otherPlan) => PLANS[plan].rank - PLANS[otherPlan].rank)
	expect(rankedPlans).toEqual([...plans])
	for (const [i, plan] of rankedPlans.entries()) {
		if (i === 0) {
			continue
		}
		const lower = PLANS[rankedPlans[i - 1] as Plan]
		const higher = PLANS[plan]

		// rank strictly increases, and every flat limit only ever rises or holds as rank climbs
		expect(higher.rank).toBeGreaterThan(lower.rank)
		for (const limitKey of ["topicLimit", "monthlyBudgetCents", "repositoryLimit"] as const) {
			expect(higher[limitKey]).toBeGreaterThanOrEqual(lower[limitKey])
		}

		// a per-interval limit has to climb at each billing interval
		for (const limitKey of ["dailyTopicLimit", "dailyScanLimit"] as const) {
			for (const billingInterval of billingIntervals) {
				expect(higher[limitKey][billingInterval]).toBeGreaterThanOrEqual(lower[limitKey][billingInterval])
			}
		}
	}
})

// Enterprise keeps every Premium gate, so a gate that names Plus or Premium lets an Enterprise user through
test("a user on enterprise passes each gate that Plus or Premium passes", () => {
	const { enterprise, premium } = PLANS
	expect(enterprise.canEmailCarl).toBe(true)
	expect(enterprise.canUseAiAgentApiKeys).toBe(true)
	expect(userTopicLimit({ plan: "enterprise", freeTopicLimit: 3 })).toBe(25)
	expect(enterprise.imageRegenerationLimit).toBe(30)

	// every other limit equals Premium's at both billing intervals, and the plan alone has a repository
	const ownKeys = new Set(["rank", "repositoryLimit", "monthlyBudgetCents", "monthlyBudgetCutoffShares"])
	for (const [limitKey, premiumLimit] of Object.entries(premium)) {
		if (!ownKeys.has(limitKey) && !limitKey.startsWith("price")) {
			expect(enterprise[limitKey as keyof typeof enterprise] as unknown).toEqual(premiumLimit)
		}
	}

	// the plan's own rank, repository, budget, prices, and name
	expect([enterprise.rank, enterprise.repositoryLimit, enterprise.monthlyBudgetCents]).toEqual([3, 1, 25000])
	expect([enterprise.priceMonthlyCents, enterprise.priceYearlyCents]).toEqual([29900, 299000])
	expect(PLAN_NAMES).toEqual({
		free: "Free",
		plus: "Plus",
		premium: "Premium",
		enterprise: "Enterprise",
		enterpriseGrowth: "Enterprise Growth",
		enterpriseScale: "Enterprise Scale",
	})
})

test("the monthly coffee fund grows with the Enterprise tier unless the account has an override", () => {
	// the budget used for reservations and account activity comes from the same tier as the plan card
	const account = { isAdmin: false, budgetOverrideCents: null }
	expect(userBudgetCents({ ...account, plan: "enterprise" })).toBe(25_000)
	expect(userBudgetCents({ ...account, plan: "enterpriseGrowth" })).toBe(65_000)
	expect(userBudgetCents({ ...account, plan: "enterpriseScale" })).toBe(160_000)
	expect(userBudgetCents({ ...account, plan: "enterpriseScale", budgetOverrideCents: 10_000 })).toBe(10_000)
})

// every plan defines every billing interval, so a read can never land on an undefined limit
test("every plan defines both intervals for every per-billingInterval limit", () => {
	// every plan by two limits by two intervals, all of which have to be a real number
	for (const plan of Object.values(PLANS)) {
		for (const limitKey of ["dailyTopicLimit", "dailyScanLimit"] as const) {
			for (const billingInterval of billingIntervals) {
				expect(typeof plan[limitKey][billingInterval]).toBe("number")
			}
		}
	}
})

// yearly plan cannot support metered overage, so its limit is hard while monthly's is soft.
test("yearly is never the lesser billingInterval", () => {
	for (const plan of Object.values(PLANS)) {
		for (const limitKey of ["dailyTopicLimit", "dailyScanLimit"] as const) {
			expect(plan[limitKey].yearly).toBeGreaterThanOrEqual(plan[limitKey].monthly)
		}
	}
})

// a plus user on October 20 with three daily topics at about 8 cents a scan has 295 cents of daily scans left, so the
// daily scans cutoff sits at 80 percent, between the podcast episodes cutoff and the manual scans cutoff
test("the cutoffs come lowest share first, with the daily scans cutoff where the rest of the budget covers them", () => {
	const userAccess = { isAdmin: false, plan: "plus" as const, budgetOverrideCents: null }
	const monthlyBudgetCutoffs = toMonthlyBudgetCutoffs({
		userAccess,
		dailyScanCentsLeft: 295,
		scheduledInspectionCentsLeft: 0,
	})
	expect(monthlyBudgetCutoffs.map((cutoff) => cutoff.kind)).toEqual([
		"spokenQuestions",
		"fullPodcastEpisodes",
		"podcastEpisodes",
		"dailyScans",
		"manualScans",
	])
	expect(monthlyBudgetCutoffs.find((cutoff) => cutoff.kind === "dailyScans")?.budgetShare).toBeCloseTo(0.803)
})

// daily scans that cost more than the whole budget run weekly from the first cent, and no daily topics means no cutoff
test("the daily scans cutoff floors at zero, and a user with no daily scans left has none", () => {
	const userAccess = { isAdmin: false, plan: "free" as const, budgetOverrideCents: null }
	const toDailyScansCutoff = (dailyScanCentsLeft: number): MonthlyBudgetCutoff | undefined =>
		toMonthlyBudgetCutoffs({ userAccess, dailyScanCentsLeft, scheduledInspectionCentsLeft: 0 }).find(
			(cutoff) => cutoff.kind === "dailyScans",
		)
	expect(toDailyScansCutoff(450)?.budgetShare).toBe(0)
	expect(toDailyScansCutoff(0)).toBeUndefined()
})

// the free plan has no full podcast episodes, and an admin with no override has no cutoffs at all
test("a plan's missing cutoff is left out, and an admin with no budget override has none", () => {
	const freeKinds = toMonthlyBudgetCutoffs({
		userAccess: { isAdmin: false, plan: "free", budgetOverrideCents: null },
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: 0,
	}).map((cutoff) => cutoff.kind)
	expect(freeKinds).toEqual(["spokenQuestions", "podcastEpisodes", "manualScans"])
	const adminCutoffs = toMonthlyBudgetCutoffs({
		userAccess: { isAdmin: true, plan: "free", budgetOverrideCents: null },
		dailyScanCentsLeft: 300,
		scheduledInspectionCentsLeft: 0,
	})
	expect(adminCutoffs).toEqual([])
})

// the inspection cutoff sits after the podcast episode cutoff, and only a plan with inspections has it
test("the cutoff kinds keep their order, and only a plan with inspections has the manual Inspections cutoff", () => {
	expect([...monthlyBudgetCutoffKinds]).toEqual([
		"spokenQuestions",
		"fullPodcastEpisodes",
		"podcastEpisodes",
		"dailyScans",
		"manualInspections",
		"manualScans",
	])

	// a premium user's cutoffs leave out the manual Inspections cutoff, and an Enterprise user's list it at its share
	const toCutoffs = (plan: Plan): MonthlyBudgetCutoff[] =>
		toMonthlyBudgetCutoffs({
			userAccess: { isAdmin: false, plan, budgetOverrideCents: null },
			dailyScanCentsLeft: 0,
			scheduledInspectionCentsLeft: 0,
		})
	const premiumKinds = toCutoffs("premium").map((cutoff) => cutoff.kind)
	expect(premiumKinds).not.toContain("manualInspections")
	expect(toCutoffs("enterprise")).toEqual([
		{ kind: "spokenQuestions", budgetShare: 0.5 },
		{ kind: "fullPodcastEpisodes", budgetShare: 0.7 },
		{ kind: "manualInspections", budgetShare: 0.8 },
		{ kind: "podcastEpisodes", budgetShare: 0.85 },
		{ kind: "manualScans", budgetShare: 0.9 },
	])

	// a plan has the manual Inspections cutoff exactly if it has a repository, which the spend meter's spent line reads
	for (const plan of plans) {
		const { manualInspections } = PLANS[plan].monthlyBudgetCutoffShares
		expect(manualInspections !== null).toBe(PLANS[plan].repositoryLimit > 0)
	}
})

// the reserve for scheduled Inspections lowers the manual Inspections cutoff, which is marked lowered for the meter's
// dashed circle, and a cutoff at the plan's share is not marked
test("a cutoff the reserve lowers is marked lowered, and one at the plan's share is not", () => {
	// $24 of scheduled Inspections left on a $115 budget override lowers the manual Inspections cutoff to 79%
	const reservedCutoffs = toMonthlyBudgetCutoffs({
		userAccess: { isAdmin: false, plan: "enterprise", budgetOverrideCents: 11500 },
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: 2400,
	})
	const loweredCutoffs = reservedCutoffs.filter((cutoff) => cutoff.isLowered)
	expect(loweredCutoffs.map((cutoff) => cutoff.kind)).toEqual(["manualInspections"])
	expect(loweredCutoffs.map((cutoff) => Math.round(cutoff.budgetShare * 100))).toEqual([79])

	// a reserve that leaves a cutoff at its plan's share marks nothing, and no other kind is ever marked
	const unreservedCutoffs = toMonthlyBudgetCutoffs({
		userAccess: { isAdmin: false, plan: "enterprise", budgetOverrideCents: 11500 },
		dailyScanCentsLeft: 3000,
		scheduledInspectionCentsLeft: 0,
	})
	expect(unreservedCutoffs.some((cutoff) => cutoff.isLowered)).toBe(false)
})

// a fraction of a cent rounds to the nearest cent
test("a saved frequency holds where the plan and the GitHub App allow it, and every kind offers weekly alike", () => {
	// a saved monthly choice holds for every kind, Security included
	expect(inspectionOwnerFrequency("enterpriseGrowth", "security", false, "monthly")).toBe("monthly")
	expect(inspectionOwnerFrequency("enterpriseScale", "security", true, "monthly")).toBe("monthly")

	// with nothing saved, Scale reads Security weekly with or without the GitHub App
	expect(inspectionOwnerFrequency("enterpriseScale", "security", true)).toBe("weekly")
	expect(inspectionOwnerFrequency("enterpriseScale", "security", false)).toBe("weekly")

	// a saved push starts on a push on Enterprise Scale with the GitHub App, and falls back to the plan's schedule
	// anywhere else
	expect(inspectionOwnerFrequency("enterpriseScale", "quality", true, "push")).toBe("push")
	expect(inspectionOwnerFrequency("enterpriseScale", "quality", false, "push")).toBe("weekly")
	expect(inspectionOwnerFrequency("enterprise", "quality", true, "push")).toBe("monthly")
	expect(inspectionOwnerFrequency("enterpriseGrowth", "quality", true, "push")).toBe("weekly")
	expect(canStartInspectionsOnPush("enterpriseScale", true)).toBe(true)
	expect(canStartInspectionsOnPush("enterpriseGrowth", true)).toBe(false)

	// an admin may pick On push on any plan to test it, still only with the GitHub App
	expect(inspectionOwnerFrequency("premium", "quality", true, "push", true)).toBe("push")
	expect(canStartInspectionsOnPush("premium", true, true)).toBe(true)
	expect(canStartInspectionsOnPush("premium", false, true)).toBe(false)

	// a saved weekly choice runs monthly where the plan allows only monthly
	expect(inspectionOwnerFrequency("enterprise", "quality", false, "weekly")).toBe("monthly")

	// a plan without inspections reads the Enterprise column
	expect(inspectionOwnerFrequency("premium", "upgrades", false)).toBe("weekly")
	expect(inspectionOwnerFrequency("premium", "quality", false)).toBe("monthly")

	// the weekly choice, which a weekly or push plan frequency offers for every kind
	expect(canScheduleWeeklyInspections("enterpriseGrowth", "security", false)).toBe(true)
	expect(canScheduleWeeklyInspections("enterpriseScale", "security", false)).toBe(true)
	expect(canScheduleWeeklyInspections("enterpriseGrowth", "quality", false)).toBe(true)
	expect(canScheduleWeeklyInspections("enterprise", "quality", false)).toBe(false)
})

test("toCentsFromDollars rounds dollars to whole cents", () => {
	expect(toCentsFromDollars(0.123456)).toBe(12)
	expect(toCentsFromDollars(1.2)).toBe(120)
})

// no recent costs have no mean, two scans at 8 and 10 cents average 9 cents, and float noise never adds a fraction
test("toMeanCostCents averages the recent costs in cents", () => {
	expect(toMeanCostCents([])).toBeNull()
	expect(toMeanCostCents([0.08, 0.1])).toBe(9)
	expect(toMeanCostCents([2.75, 2.75, 2.75])).toBe(275)
})

// only a monthly web subscription with a card bills a scan past the daily limit
test("isOverageBillable bills a monthly web subscription with a card and no other", () => {
	const monthlyWithCard = { billingInterval: "monthly", hasPaymentMethod: true } as const
	expect(isOverageBillable({ ...monthlyWithCard, provider: WEB_BILLING_PROVIDER })).toBe(true)

	// a store subscription has no metered price, and a free user has no provider at all
	expect(isOverageBillable({ ...monthlyWithCard, provider: "app_store" })).toBe(false)
	expect(isOverageBillable({ ...monthlyWithCard, provider: "play_store" })).toBe(false)
	expect(isOverageBillable({ ...monthlyWithCard, provider: null })).toBe(false)

	// a yearly web subscription has no overage price, and one without a card has nothing to charge
	expect(isOverageBillable({ provider: WEB_BILLING_PROVIDER, billingInterval: "yearly", hasPaymentMethod: true })).toBe(
		false,
	)
	expect(
		isOverageBillable({ provider: WEB_BILLING_PROVIDER, billingInterval: "monthly", hasPaymentMethod: false }),
	).toBe(false)
})

// the migration stamps legacy accounts with three slots while new accounts use the current catalog
test("Free has one Topic for new accounts and preserves grandfathered three-Topic allowances", () => {
	expect(PLANS.free.topicLimit).toBe(1)
	expect(userTopicLimit({ plan: "free", freeTopicLimit: 1 })).toBe(1)
	expect(userTopicLimit({ plan: "free", freeTopicLimit: 3 })).toBe(3)
	expect(userTopicLimit({ plan: "free" })).toBe(1)
	expect(userTopicLimit({ plan: "plus", freeTopicLimit: 3 })).toBe(10)
	expect(userTopicLimit({ plan: "premium", freeTopicLimit: 3 })).toBe(25)
})

test("each plan limits a Topic Post's body images, and the largest file size bounds every upload", () => {
	expect([
		PLANS.free.topicPostBodyImageLimit,
		PLANS.plus.topicPostBodyImageLimit,
		PLANS.premium.topicPostBodyImageLimit,
	]).toEqual([5, 20, 40])
	expect(PLANS.free.topicPostBodyImageBytes).toBe(5 * 1024 * 1024)
	expect(PLANS.premium.topicPostBodyImageBytes).toBe(10 * 1024 * 1024)
	expect(MAX_TOPIC_POST_BODY_IMAGE_BYTES).toBe(10 * 1024 * 1024)
})
