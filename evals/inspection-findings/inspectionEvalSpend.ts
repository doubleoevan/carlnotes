// keep one durable spend limit across every evaluation process of a change
import { Database } from "bun:sqlite"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"

// the default spend limit in dollars. INSPECTION_EVAL_LIMIT_DOLLARS may lower the limit
const DEFAULT_LIMIT_DOLLARS = 200

/**
 * Returns the default spend limit in dollars, or a lower limit that INSPECTION_EVAL_LIMIT_DOLLARS names.
 */
export function readEvalLimitDollars(limitSetting: string | undefined): number {
	if (limitSetting === undefined) {
		return DEFAULT_LIMIT_DOLLARS
	}

	// refuse an empty value too. Number reads an empty value as 0
	const limitDollars = limitSetting.trim() ? Number(limitSetting) : Number.NaN
	if (!(limitDollars > 0 && limitDollars <= DEFAULT_LIMIT_DOLLARS)) {
		throw new Error(`INSPECTION_EVAL_LIMIT_DOLLARS must be above 0 and at most ${DEFAULT_LIMIT_DOLLARS}`)
	}
	return limitDollars
}

/**
 * Shares the evaluation allowance across arms, retries and process restarts.
 */
export function createEvalSpendRecord(
	spendRecordPath: string,
	limitDollars = DEFAULT_LIMIT_DOLLARS,
): {
	record: (modelAttempt: Pick<InspectionModelAttempt, "id" | "costDollars" | "status">, pendingCents?: number) => void
	totalMicrodollars: () => number
	close: () => void
} {
	const spendDatabase = new Database(spendRecordPath, { create: true })
	spendDatabase.exec("PRAGMA busy_timeout=10000")
	spendDatabase.exec(
		"CREATE TABLE IF NOT EXISTS charges (id TEXT PRIMARY KEY, amount INTEGER NOT NULL, pending INTEGER NOT NULL)",
	)
	// Serialize admissions even when separate processes run concurrently.
	const totalSpendQuery = spendDatabase.query<{ amount: number }, []>(
		"SELECT coalesce(sum(amount),0) AS amount FROM charges",
	)
	const recordAttempt = spendDatabase.transaction(
		(modelAttempt: Pick<InspectionModelAttempt, "id" | "costDollars" | "status">, pendingCents?: number) => {
			// retain unresolved charges until a real cost arrives
			if (modelAttempt.status !== "pending") {
				if (modelAttempt.costDollars !== null) {
					const costMicrodollars = Math.ceil(modelAttempt.costDollars * 1_000_000)
					spendDatabase.run("UPDATE charges SET amount = ?, pending = 0 WHERE id = ? AND pending = 1", [
						costMicrodollars,
						modelAttempt.id,
					])
				}
				return
			}

			// Reject unpriced calls and leave one microdollar below the hard limit.
			const pendingMicrodollars = (pendingCents ?? 0) * 10_000
			if (
				!Number.isSafeInteger(pendingMicrodollars) ||
				pendingMicrodollars <= 0 ||
				(totalSpendQuery.get()?.amount ?? 0) + pendingMicrodollars >= limitDollars * 1_000_000
			) {
				throw new Error("Inspection evaluation spend limit reached or price missing")
			}
			// hold the reserved amount until the model attempt's final cost arrives
			spendDatabase.run("INSERT INTO charges VALUES (?, ?, 1)", [modelAttempt.id, pendingMicrodollars])
		},
	)
	return {
		record: recordAttempt.immediate,
		totalMicrodollars: () => totalSpendQuery.get()?.amount ?? 0,
		close: () => spendDatabase.close(),
	}
}

// Enable the shared allowance only for explicitly metered evaluation runs.
const spendRecordPath = Bun.env.INSPECTION_EVAL_LEDGER
if (Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS && !spendRecordPath) {
	throw new Error("INSPECTION_EVAL_LIMIT_DOLLARS needs INSPECTION_EVAL_LEDGER, which records the spend it limits")
}
const limitDollars = readEvalLimitDollars(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS)
const evalSpendRecord = spendRecordPath ? createEvalSpendRecord(spendRecordPath, limitDollars) : undefined

/**
 * Reserves a pending charge for one model attempt and records its cost under its original attempt id.
 */
export function recordEvalSpend(modelAttempt: InspectionModelAttempt, pendingCents?: number): void {
	evalSpendRecord?.record(modelAttempt, pendingCents)
}
