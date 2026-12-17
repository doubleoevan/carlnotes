// Keep one durable spend ceiling across the evaluation processes for a change.
import { Database } from "bun:sqlite"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"

// Reserve the maximum up front and replace it with the receipt when known.
const LIMIT_MICRODOLLARS = 200_000_000

/** Share the evaluation allowance across arms, retries and process restarts. */
export function createEvaluationLedger(ledgerPath: string): {
	record: (modelAttempt: Pick<InspectionModelAttempt, "id" | "costDollars" | "status">, pendingCents?: number) => void
	totalMicrodollars: () => number
	close: () => void
} {
	const ledgerDatabase = new Database(ledgerPath, { create: true })
	ledgerDatabase.exec("PRAGMA busy_timeout=10000")
	ledgerDatabase.exec(
		"CREATE TABLE IF NOT EXISTS charges (id TEXT PRIMARY KEY, amount INTEGER NOT NULL, pending INTEGER NOT NULL)",
	)
	// Serialize admissions even when separate processes run concurrently.
	const totalSpendQuery = ledgerDatabase.query<{ amount: number }, []>(
		"SELECT coalesce(sum(amount),0) AS amount FROM charges",
	)
	const recordAttempt = ledgerDatabase.transaction(
		(modelAttempt: Pick<InspectionModelAttempt, "id" | "costDollars" | "status">, pendingCents?: number) => {
			// Retain unresolved charges until a real receipt arrives.
			if (modelAttempt.status !== "pending") {
				if (modelAttempt.costDollars !== null) {
					const costMicrodollars = Math.ceil(modelAttempt.costDollars * 1_000_000)
					ledgerDatabase.run("UPDATE charges SET amount = ?, pending = 0 WHERE id = ? AND pending = 1", [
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
				(totalSpendQuery.get()?.amount ?? 0) + pendingMicrodollars >= LIMIT_MICRODOLLARS
			) {
				throw new Error("Inspection evaluation spend limit reached or price missing")
			}
			// Hold this amount until the terminal receipt arrives.
			ledgerDatabase.run("INSERT INTO charges VALUES (?, ?, 1)", [modelAttempt.id, pendingMicrodollars])
		},
	)
	return {
		record: recordAttempt.immediate,
		totalMicrodollars: () => totalSpendQuery.get()?.amount ?? 0,
		close: () => ledgerDatabase.close(),
	}
}

// Enable the shared allowance only for explicitly metered evaluation runs.
const ledgerPath = Bun.env.INSPECTION_EVAL_LEDGER
const evaluationLedger = ledgerPath ? createEvaluationLedger(ledgerPath) : undefined

/** Track one receipt under its original attempt identity. */
export function recordEvalSpend(modelAttempt: InspectionModelAttempt, pendingCents?: number): void {
	evaluationLedger?.record(modelAttempt, pendingCents)
}
