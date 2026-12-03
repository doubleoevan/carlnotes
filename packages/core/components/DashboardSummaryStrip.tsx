// the summary strip's counts on the app's details line
import { type DashboardSummary, toDashboardSummaryCounts } from "@carlnotes/contracts/dashboards"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { ComponentType } from "react"
import type { DetailsLineProps } from "./DetailsLine"

// each app's details line
export type DashboardSummaryStripElements = { DetailsLine: ComponentType<DetailsLineProps> }

/**
 * Shows a Dashboard's summary counts on one details line.
 */
export function DashboardSummaryStrip({
	summary,
	details,
	elements: { DetailsLine },
}: ({ summary: DashboardSummary; details?: never } | { details: string[]; summary?: never }) & {
	elements: DashboardSummaryStripElements
}) {
	return (
		<DetailsLine
			details={details ?? toDashboardSummaryCounts(summary).map(({ count, noun }) => toCountLabel(count, noun))}
		/>
	)
}
