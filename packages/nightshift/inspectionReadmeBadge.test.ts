import { expect, test } from "bun:test"
import { toInspectionReadmeBadgeSvg } from "./inspectionReadmeBadge"

// format a score as the report card does, with two decimal places
const formatScore = (score: number): string => `${score.toFixed(2)}%`

for (const [reportState, score, partialOpenCount, badgeText] of [
	["complete", 91.5, undefined, "91.50%"],
	["partial", 87.25, 7, "87.25%"],
	["ungraded", null, 20, "20 issues"],
	["ungraded one-issue", null, 1, "1 issue"],
	["unpublished", null, undefined, "pending"],
] as const) {
	test(`a ${reportState} report's badge shows ${badgeText} and never says partial`, () => {
		const svg = toInspectionReadmeBadgeSvg("performance", score, formatScore, partialOpenCount)
		expect(svg).toContain(`>${badgeText}</text>`)
		expect(svg).toContain(`aria-label="performance: ${badgeText}"`)
		expect(svg).not.toContain("partial")
	})
}
