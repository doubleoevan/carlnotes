import { expect, test } from "bun:test"
import {
	type AnalyzerCase,
	type AnalyzerScore,
	analyzerChoice,
	hasPerfectOpusScore,
	passesComparisonBar,
} from "./analyzerChoice"

function observation(
	kind: AnalyzerScore["kind"],
	own: Partial<AnalyzerScore> = {},
	other: Partial<AnalyzerScore> = {},
): AnalyzerCase {
	// Give both models the same starting labels.
	const score = {
		name: kind,
		kind,
		found: 2,
		falseFindings: 0,
		misses: [],
		units: 3,
		passed: 3,
		complete: true,
		failed: 0,
		empty: 0,
	}
	// Apply differences to each analyzer independently.
	return {
		name: kind,
		kind,
		opus: { ...score, analyzer: "anthropicStandard", ...own },
		fable: { ...score, analyzer: "anthropicPremium", ...other },
	}
}
// Keep the other kinds perfect so neither requires Fable.
const perfect = [observation("quality"), observation("upgrades")].map((row) => ({ ...row, fable: undefined }))
test("skip Fable only for an intact perfect kind, retaining Fable on a cap or failed gate", () => {
	// Use a complete pass in each kind.
	const rows = [...perfect, observation("performance")]
	expect(hasPerfectOpusScore(rows)).toBe(true)
	expect(analyzerChoice(rows, true, false)).toBe("anthropicStandard")
	// Retain the baseline for incomplete or blocked evidence.
	expect(analyzerChoice(rows, true, true)).toBe("anthropicPremium")
	expect(analyzerChoice(rows, false, false)).toBe("anthropicPremium")
	expect(analyzerChoice(perfect, true, false)).toBe("anthropicPremium")
	expect(hasPerfectOpusScore([observation("performance", { empty: 1 })])).toBe(false)
})
// Exercise both comparison axes independently.
test("compare complete matched observations by kind for ties, misses and false findings", () => {
	// Hold the misses equal in both models.
	const miss = { misses: ["unseen"], found: 1, passed: 2 }
	const tie = observation("performance", miss, miss)
	expect(hasPerfectOpusScore([tie])).toBe(false)
	expect(analyzerChoice([...perfect, tie], true, false)).toBe("anthropicStandard")
	expect(analyzerChoice([...perfect, { ...tie, fable: undefined }], true, false)).toBe("anthropicPremium")
	// Keep the baseline when either axis loses.
	expect(analyzerChoice([...perfect, observation("performance", miss)], true, false)).toBe("anthropicPremium")
	expect(analyzerChoice([...perfect, observation("performance", { falseFindings: 1, passed: 2 })], true, false)).toBe(
		"anthropicPremium",
	)
	expect(analyzerChoice([...perfect, observation("performance", miss, { failed: 1 })], true, false)).toBe(
		"anthropicPremium",
	)
})

test("keep a passing but imperfect package tie eligible without skipping Fable", () => {
	// Simulate a package suite that accepted nine of ten plants.
	const partial = { found: 9, units: 20, passed: 19 }
	const row = observation("upgrades", partial, partial)
	expect(passesComparisonBar(row.opus)).toBe(true)
	expect(hasPerfectOpusScore([row])).toBe(false)
	const rows = [observation("performance"), observation("quality"), row]
	expect(
		analyzerChoice(
			rows,
			rows.every((item) => passesComparisonBar(item.opus)),
			false,
		),
	).toBe("anthropicStandard")
	expect(passesComparisonBar(observation("quality", partial).opus)).toBe(false)
})
