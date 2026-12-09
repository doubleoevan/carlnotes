// monthly budget cutoff table tests: a row for each cutoff in order, each plan's share, the labels for no fixed share,
// the blank cells, the docs page's copy of the table, and the docs page's monthly budgets and scan estimates
import { expect, test } from "bun:test"
import { plans } from "@carlnotes/contracts/enums"
import { PLAN_NAMES, PLANS } from "@carlnotes/contracts/plans"
import { toWholeDollarLabel } from "@carlnotes/core/lib/labels"
import { toMonthlyScanEstimate } from "@carlnotes/core/lib/planCards"
import { toMonthlyBudgetCutoffRows } from "./MonthlyBudgetCutoffTable"

// the docs page that keeps a copy of the table
const DOCS_PLANS_AND_LIMITS_URL = new URL(
	"../../../../docs/src/content/docs/account/plans-and-limits.md",
	import.meta.url,
)

// the rows follow the order the plans stop each kind of spend, and end with the spent budget
test("the monthly budget cutoff table has a row per cutoff and ends with the spent budget", () => {
	const monthlyBudgetCutoffRows = toMonthlyBudgetCutoffRows()
	expect(monthlyBudgetCutoffRows.map((monthlyBudgetCutoffRow) => monthlyBudgetCutoffRow.line)).toEqual([
		"Performance",
		"Security",
		"Tech Stack",
		"Quality inspections",
		"Speaking with Carl and Vienna pauses. You can still text with Carl",
		"New podcast episodes go short and replace the last short one",
		"New podcast episodes pause",
		"Daily brews go weekly",
		"Manual inspections pause (scheduled ones keep running)",
		"Manual brews pause. Scheduled brews keep running",
		"Every brew and paid inspection pauses until the 1st",
	])
})

// each plan's share reads as a percent, a plan with no fixed share reads the cutoff's own label, and a plan without the
// two inspection cutoffs has a blank cell with no "None"
test("each plan's cell is its share, the cutoff's label without a fixed share, or blank", () => {
	const monthlyBudgetCutoffRows = toMonthlyBudgetCutoffRows()
	expect(monthlyBudgetCutoffRows[3]?.planCells).toEqual({
		free: "1 public repo monthly",
		plus: "1 public repo monthly",
		premium: "1 public repo monthly",
		enterprise: "monthly",
		enterpriseGrowth: "weekly",
		enterpriseScale: "weekly",
	})
	expect(monthlyBudgetCutoffRows[4]?.planCells).toEqual({
		free: "15%",
		plus: "40%",
		premium: "50%",
		enterprise: "50%",
		enterpriseGrowth: "50%",
		enterpriseScale: "50%",
	})
	expect(monthlyBudgetCutoffRows[5]?.planCells).toEqual({
		free: "Always short",
		plus: "60%",
		premium: "70%",
		enterprise: "70%",
		enterpriseGrowth: "70%",
		enterpriseScale: "70%",
	})
	expect(monthlyBudgetCutoffRows[6]?.planCells).toEqual({
		free: "20%",
		plus: "75%",
		premium: "85%",
		enterprise: "85%",
		enterpriseGrowth: "85%",
		enterpriseScale: "85%",
	})
	expect(monthlyBudgetCutoffRows[7]?.planCells).toEqual({
		free: "Moves each day",
		plus: "Moves each day",
		premium: "Moves each day",
		enterprise: "Moves each day",
		enterpriseGrowth: "Moves each day",
		enterpriseScale: "Moves each day",
	})
	expect(monthlyBudgetCutoffRows[8]?.planCells).toEqual({
		free: "",
		plus: "",
		premium: "",
		enterprise: "80%",
		enterpriseGrowth: "80%",
		enterpriseScale: "80%",
	})
	expect(monthlyBudgetCutoffRows[10]?.planCells).toEqual({
		free: "100%",
		plus: "100%",
		premium: "100%",
		enterprise: "100%",
		enterpriseGrowth: "100%",
		enterpriseScale: "100%",
	})
})

// the docs page keeps its own markdown table, which the docs search reads, and it must match the plans page's table
// cell for cell, header included
test("the docs' cutoff table matches the plans page's monthly budget cutoff table", async () => {
	const docsMarkdown = await Bun.file(DOCS_PLANS_AND_LIMITS_URL).text()
	expect(toDocsCutoffTableRows(docsMarkdown)).toEqual(toPlansPageCutoffTableRows())
})

// a docs table that reads "None" where the plans page leaves a cell blank does not match
test("a docs cutoff table with None in a blank cell does not match the plans page's table", async () => {
	const docsMarkdown = await Bun.file(DOCS_PLANS_AND_LIMITS_URL).text()
	const noneMarkdown = docsMarkdown.replace(
		"| Manual inspections pause (scheduled ones keep running) | | | | 80% |",
		"| Manual inspections pause (scheduled ones keep running) | None | None | None | 80% |",
	)
	expect(noneMarkdown).not.toBe(docsMarkdown)
	expect(toDocsCutoffTableRows(noneMarkdown)).not.toEqual(toPlansPageCutoffTableRows())
})

// the docs page's cutoff table, each row split into its cells, without the divider row
function toDocsCutoffTableRows(docsMarkdown: string): string[][] {
	const docsSection = docsMarkdown.split("## When the coffee fund runs low")[1]?.split("\n## ")[0] ?? ""
	// the table lines but the divider row, each split into its cells
	return docsSection
		.split("\n")
		.filter((line) => line.startsWith("|") && !line.startsWith("| ---"))
		.map((line) =>
			line
				.split("|")
				.slice(1, -1)
				.map((cell) => cell.trim()),
		)
}

// the plans page's header and rows, in the same shape
function toPlansPageCutoffTableRows(): string[][] {
	return [
		["", ...plans.map((plan) => PLAN_NAMES[plan])],
		...toMonthlyBudgetCutoffRows().map(({ line, planCells }) => [line, ...plans.map((plan) => planCells[plan])]),
	]
}

// the docs page types each plan's monthly budget and scan estimate by hand, so both must match the plans catalog
test("the docs' monthly budgets and scan estimates match the plans catalog", async () => {
	// each plan's budget and estimate, in the order the docs page uses
	const docsMarkdown = await Bun.file(DOCS_PLANS_AND_LIMITS_URL).text()
	const budgetLabels = plans.map((plan) => toWholeDollarLabel(PLANS[plan].monthlyBudgetCents))
	const [freeEstimate, plusEstimate, premiumEstimate] = [PLANS.free, PLANS.plus, PLANS.premium].map((plan) =>
		toMonthlyScanEstimate(plan.monthlyBudgetCents),
	)

	// the table row, the account page paragraph, and the estimate quote
	expect(docsMarkdown).toContain(`| Coffee fund a month | ${budgetLabels.join(" | ")} |`)
	for (const [index, plan] of plans.entries()) {
		expect(docsMarkdown).toContain(`${budgetLabels[index]} on **${PLAN_NAMES[plan]}**`)
	}
	expect(docsMarkdown).toContain(`"About ${freeEstimate}, ${plusEstimate}, or ${premiumEstimate} Brews a month"`)
})
