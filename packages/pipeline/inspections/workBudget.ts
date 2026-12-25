// limit the work that one repository can ask for. the steps take about the same time each, so files that were written
// to be slow end as soon as many ordinary ones

/** The work that is left for a whole snapshot. */
export type WorkBudget = { remainingSteps: number }

/**
 * Takes work from the budget. Returns false once nothing is left.
 */
export function spendSteps(workBudget: WorkBudget, stepCount: number): boolean {
	workBudget.remainingSteps -= stepCount
	return workBudget.remainingSteps > 0
}
