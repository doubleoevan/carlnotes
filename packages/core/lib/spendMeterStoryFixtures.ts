import type { MonthlySpend } from "@carlnotes/contracts/activity"
import { PLANS, toMonthlyBudgetCutoffs } from "@carlnotes/contracts/plans"

// the cutoff-enabled account shared by web and mobile component previews
export const SPEND_METER_STORY_ACTIVITY: MonthlySpend = {
	scanSpendCents: 10,
	chatSpendCents: 0,
	podcastEpisodeSpendCents: 0,
	inspectionSpendCents: 0,
	budgetCents: 300,
	monthlyBudgetCutoffs: [
		{ kind: "spokenQuestions", budgetShare: 0.15 },
		{ kind: "podcastEpisodes", budgetShare: 0.2 },
		{ kind: "dailyScans", budgetShare: 0.58 },
		{ kind: "manualScans", budgetShare: 0.9 },
	],
}

// all three cost categories at the phone account card's narrow width
export const SPEND_METER_STORY_NARROW_ACTIVITY: MonthlySpend = {
	...SPEND_METER_STORY_ACTIVITY,
	scanSpendCents: 374,
	podcastEpisodeSpendCents: 1449,
	inspectionSpendCents: 0,
	chatSpendCents: 870,
	budgetCents: 100000,
}

// an Enterprise account with an Inspection this month, whose $52.50 of scheduled Inspections left lowers the manual
// inspections cutoff to a dashed circle at 79%
export const SPEND_METER_STORY_INSPECTION_ACTIVITY: MonthlySpend = {
	scanSpendCents: 1800,
	podcastEpisodeSpendCents: 900,
	chatSpendCents: 300,
	inspectionSpendCents: 2380,
	budgetCents: PLANS.enterprise.monthlyBudgetCents,
	monthlyBudgetCutoffs: toMonthlyBudgetCutoffs({
		userAccess: { isAdmin: false, plan: "enterprise", budgetOverrideCents: null },
		dailyScanCentsLeft: 0,
		scheduledInspectionCentsLeft: 5250,
	}),
}
