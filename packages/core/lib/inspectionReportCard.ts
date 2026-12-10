// an inspection Topic's report card, the same on the web and in the app: its words, each score's text, the line of each
// row, and the subjects this release knows
import type { InspectionReportCard, InspectionSeverityCounts } from "@carlnotes/contracts/inspectionReportCards"
import {
	INSPECTION_SUBJECT_NAMES,
	type InspectionFindingSeverity,
	type InspectionSubject,
	inspectionFindingSeverities,
	inspectionSubjects,
} from "@carlnotes/contracts/inspections"

// the words of the report card and of the button that opens it
export const INSPECTION_REPORT_CARD_COPY = {
	openButtonLabel: "Report",
	description:
		"Health Code starts at 100%. Each open issue lowers the score based on its severity and the amount of code inspected. Reopened issues and issues in frequently used code count more.",
	stackHealthDescription:
		"Open and reopened replacement issues lower Stack health. Optional features leave the score unchanged.",
	overallName: "Overall",
	fixAllLabel: "Fix all",
	fixSubjectLabel: "Fix",
	noOpenIssuesLine: "No open issues",
	clearSubjectLabel: "Show every type",
} as const

// whether a score rose or fell since the last inspection, which picks its arrow and its color, and its words with the
// change, as "Up 10.3%"
export type InspectionScoreTrend = { direction: "up" | "down"; text: string }

// each direction's word at the start of the trend's words, and the color of its arrow: green up and red down
const TREND_WORDS: Record<InspectionScoreTrend["direction"], string> = { up: "Up", down: "Down" }
export const TREND_ARROW_CLASSES: Record<InspectionScoreTrend["direction"], string> = {
	up: "text-trend-up",
	down: "text-trend-down",
}

/**
 * Returns a row's open issues by severity, the worst first, as "2 critical · 1 high", or the line of no open issue.
 */
export function toSeverityCountsLine(severityCounts: InspectionSeverityCounts): string {
	const severityTexts = inspectionFindingSeverities.flatMap((severity: InspectionFindingSeverity) =>
		severityCounts[severity] > 0 ? [`${severityCounts[severity]} ${severity}`] : [],
	)
	return severityTexts.length ? severityTexts.join(" · ") : INSPECTION_REPORT_CARD_COPY.noOpenIssuesLine
}

/**
 * Shows whole scores as "100%" and fractional scores with two decimals, as "99.80%".
 */
export function toInspectionScoreText(score: number): string {
	return `${Number.isInteger(score) ? score : score.toFixed(2)}%`
}

/**
 * Returns the score's trend since the last inspection, with the change in points to two decimals and no trailing zero,
 * as "Up 10.3%" or "Down 2.43%", or null if it held or there is no inspection before.
 */
export function toInspectionScoreTrend(scoreChange: number | null): InspectionScoreTrend | null {
	if (!scoreChange) {
		return null
	}
	const direction = scoreChange > 0 ? "up" : "down"
	const changeText = `${Number(Math.abs(scoreChange).toFixed(2))}%`
	return { direction, text: `${TREND_WORDS[direction]} ${changeText}` }
}

/**
 * Returns the overall row's line after its trend: the open issues, the issues the inspection confirmed fixed, and the
 * dismissed issues, as "7 open · 4 fixed · 2 dismissed". A no-break space keeps each count on one line with its word.
 */
export function toOverallLine(reportCard: InspectionReportCard): string {
	const { openCount, fixedCount, dismissedCount } = reportCard
	return (
		[
			openCount && `${openCount}\u00a0open`,
			fixedCount && `${fixedCount}\u00a0fixed`,
			dismissedCount && `${dismissedCount}\u00a0dismissed`,
		]
			.filter(Boolean)
			.join(" · ") || INSPECTION_REPORT_CARD_COPY.noOpenIssuesLine
	)
}

/**
 * Returns a subject's name as the report card and the issues list's tag show it.
 */
export function toInspectionSubjectName(subject: InspectionSubject): string {
	return INSPECTION_SUBJECT_NAMES[subject]
}

/**
 * Returns the subject a stored value names, or undefined for none or for a value no subject this release knows has.
 */
export function toInspectionSubject(value: unknown): InspectionSubject | undefined {
	return inspectionSubjects.find((subject) => subject === value)
}
