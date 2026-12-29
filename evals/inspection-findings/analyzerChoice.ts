import type { InspectionKind } from "@carlnotes/contracts/enums"

export type Analyzer = "anthropicStandard" | "anthropicPremium"
export type AnalyzerScore = {
	name: string
	kind: InspectionKind
	analyzer: Analyzer
	found: number
	misses: string[]
	falseFindings: number
	complete: boolean
	failed: number
	empty: number
	units: number
	passed: number
}
export type AnalyzerCase = { name: string; kind: InspectionKind; opus?: AnalyzerScore; fable?: AnalyzerScore }

function hasCompleteScore(row: AnalyzerCase, model: "opus" | "fable"): boolean {
	// Verify the fixture and analyzer before comparing results.
	const score = row[model]
	const expectedModel = model === "opus" ? "anthropicStandard" : "anthropicPremium"
	return (
		!!score &&
		score.kind === row.kind &&
		score.name === row.name &&
		score.analyzer === expectedModel &&
		// Check execution and labels before counting the score.
		score.complete &&
		!score.failed &&
		!score.empty &&
		score.units > 0 &&
		score.passed <= score.units
	)
}

/** Skip the second analyzer only when Opus found every issue and label without an extra finding. */
export function hasPerfectOpusScore(rows: AnalyzerCase[]): boolean {
	return (
		!!rows.length &&
		rows.every(
			(row) =>
				hasCompleteScore(row, "opus") &&
				row.opus?.passed === row.opus?.units &&
				!row.opus?.misses.length &&
				!row.opus?.falseFindings,
		)
	)
}

// Compare each kind separately and require complete results for both models.
function opusMatchesOrBeatsFable(rows: AnalyzerCase[]): boolean {
	if (hasPerfectOpusScore(rows)) {
		return true
	}
	// Require paired results for every case in an open kind.
	if (
		!rows.length ||
		!rows.every(
			(row) => hasCompleteScore(row, "opus") && hasCompleteScore(row, "fable") && row.opus?.units === row.fable?.units,
		)
	) {
		return false
	}
	// Allow only a tie or improvement on both axes.
	const totalForModel = (model: "opus" | "fable", key: "found" | "falseFindings") =>
		rows.reduce((sum, result) => sum + (result[model]?.[key] ?? 0), 0)
	return (
		totalForModel("opus", "found") >= totalForModel("fable", "found") &&
		totalForModel("opus", "falseFindings") <= totalForModel("fable", "falseFindings")
	)
}

/** Keep the previous default if spending stops the test, a result is missing, or a release check fails. */
export function analyzerChoice(rows: AnalyzerCase[], opusPassedRelease: boolean, capped: boolean): Analyzer {
	// Require a complete release run and one result per fixture.
	const kinds = ["performance", "quality", "upgrades"]
	if (capped || !opusPassedRelease || new Set(rows.map((row) => row.name)).size !== rows.length) {
		return "anthropicPremium"
	}
	// Require each non-Security kind to hold independently.
	return kinds.every((kind) => opusMatchesOrBeatsFable(rows.filter((row) => row.kind === kind)))
		? "anthropicStandard"
		: "anthropicPremium"
}

/** Preserve the package suite's own allowed misses. Check ties with both models. */
export function passesComparisonBar(score: AnalyzerScore | undefined): boolean {
	return (
		!!score &&
		score.complete &&
		!score.falseFindings &&
		!score.misses.length &&
		// Require successful nonempty responses before applying the label rule.
		!score.failed &&
		!score.empty &&
		(score.kind === "upgrades" || score.passed === score.units)
	)
}
