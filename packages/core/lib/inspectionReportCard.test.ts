// the report card's words: each score as a percent, a row's severities, the trend, the overall line, and the subjects
// this release knows
import { expect, test } from "bun:test"
import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import {
	toInspectionScoreTrend,
	toInspectionSubject,
	toOverallLine,
	toSeverityCountsLine,
} from "./inspectionReportCard"
import { INSPECTION_REPORT_CARD_STORY_READS } from "./inspectionReportCardStories"

test("only fractional scores show two decimal places", () => {
	expect(toInspectionScoreText(98.42)).toBe("98.42%")
	expect(toInspectionScoreText(99.8)).toBe("99.80%")
	expect(toInspectionScoreText(85)).toBe("85%")
	expect(toInspectionScoreText(100)).toBe("100%")
	expect(toInspectionScoreText(0)).toBe("0%")
})

test("a row's severities run worst first and skip the empty ones", () => {
	expect(toSeverityCountsLine({ critical: 2, high: 0, medium: 1, low: 3 })).toBe("2 critical · 1 medium · 3 low")
	expect(toSeverityCountsLine({ critical: 0, high: 0, medium: 0, low: 0 })).toBe("No open issues")
})

test("the trend reads the change in points to two decimals with no trailing zero, and none if the score held", () => {
	expect(toInspectionScoreTrend(10.3)).toEqual({ direction: "up", text: "Up 10.3%" })
	expect(toInspectionScoreTrend(-2.43)).toEqual({ direction: "down", text: "Down 2.43%" })
	expect(toInspectionScoreTrend(5)?.text).toBe("Up 5%")
	expect(toInspectionScoreTrend(0)).toBeNull()
	expect(toInspectionScoreTrend(null)).toBeNull()
})

test("the overall line has the open issues, the fixed ones, and the dismissed ones", () => {
	const { reportCard } = INSPECTION_REPORT_CARD_STORY_READS.member
	expect(toOverallLine(reportCard)).toBe("7\u00a0open · 4\u00a0fixed · 2\u00a0dismissed")
})

test("the overall line skips zero counts and explains an empty report", () => {
	const { reportCard } = INSPECTION_REPORT_CARD_STORY_READS.member
	expect(toOverallLine({ ...reportCard, fixedCount: 0, dismissedCount: 0 })).toBe("7\u00a0open")
	expect(toOverallLine({ ...reportCard, openCount: 0, fixedCount: 0, dismissedCount: 0 })).toBe("No open issues")
})

test("only a subject this release knows reads back", () => {
	expect(toInspectionSubject("hotPathIo")).toBe("hotPathIo")
	expect(toInspectionSubject("dropTables")).toBeUndefined()
	expect(toInspectionSubject(null)).toBeUndefined()
})

test("only a positive proof count changes the report line", () => {
	const { reportCard } = INSPECTION_REPORT_CARD_STORY_READS.member
	expect(toOverallLine({ ...reportCard, fixedWithProofTestCount: 0 })).toBe(toOverallLine(reportCard))
	expect(toOverallLine({ ...reportCard, fixedWithProofTestCount: 2 })).toContain("2\u00a0with proof tests")
})
