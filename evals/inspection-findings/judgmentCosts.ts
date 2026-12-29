import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { toCallTokenPrices } from "@carlnotes/models/litellmProxy"

// Count settled attempts once. Keep setup and guidance separate from the cost of resolving a lead.
export function judgmentCosts(attempts: InspectionModelAttempt[], readLeads: number, due: number, resolved: number) {
	const calls = [...new Map(attempts.map((row) => [row.id, row])).values()]
	const stages = Object.fromEntries(
		[...Map.groupBy(calls, (row) => row.role)].map(([role, rows]) => {
			const charges = { fresh: 0, cached: 0, writes: 0, output: 0 }
			let unknown = 0
			let dollars = 0
			// Price each physical receipt at its actual prompt length.
			for (const { tokens, rates, costDollars } of rows) {
				dollars += costDollars ?? 0
				if (!tokens || costDollars === null) {
					unknown++
					continue
				}
				// Resolve the price tier before separating token classes.
				const read = tokens.cacheRead ?? 0
				const write = tokens.cacheWrite ?? 0
				const prices = toCallTokenPrices(rates, tokens.input + read + write)
				// Keep missing prices distinct from a genuine zero.
				charges.fresh += tokens.input * prices.inputCostPerToken
				charges.cached += read * prices.cacheReadInputTokenCost
				charges.writes += write * prices.cacheCreationInputTokenCost
				charges.output += tokens.output * prices.outputCostPerToken
			}
			return [role, { calls: rows.length, dollars, unknown, charges: unknown ? null : charges }]
		}),
	)
	const analysis = stages.analysis
	const total = calls.reduce((sum, call) => sum + (call.costDollars ?? 0), 0)
	const complete = calls.length > 0 && calls.every((call) => call.costDollars !== null && call.tokens !== null)
	// Keep the original per-reader denominator alongside the actual scoped workload.
	return {
		stages,
		readLeads,
		due,
		resolved,
		perResolved: complete && analysis && resolved ? analysis.dollars / resolved : null,
		perReadLead: complete && readLeads ? total / readLeads : null,
		stepsPerResolved: analysis && resolved ? analysis.calls / resolved : null,
	}
}
