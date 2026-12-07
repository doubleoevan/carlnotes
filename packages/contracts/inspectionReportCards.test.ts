// the score's change against the inspection before, and a row's open count
import { expect, test } from "bun:test"
import { toInspectionScoreChange, toOpenCount } from "./inspectionReportCards"

test("the change is the points a score rose or fell to two decimals, and none with no score before", () => {
	expect(toInspectionScoreChange(80.16, 77.61)).toBe(2.55)
	expect(toInspectionScoreChange(77.61, 80.04)).toBe(-2.43)
	expect(toInspectionScoreChange(99, 99)).toBe(0)
	expect(toInspectionScoreChange(99, null)).toBeNull()
})

test("a row's open count sums its severities", () => {
	expect(toOpenCount({ critical: 1, high: 2, medium: 3, low: 4 })).toBe(10)
	expect(toOpenCount({ critical: 0, high: 0, medium: 0, low: 0 })).toBe(0)
})
