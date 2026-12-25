// the schedule card's estimate for a user who pays for a Topic, "$10.85 this month", and the breakdown
// it opens: one row for each Topic with its cost so far, its Scans or Inspections left and its estimate, and a total
import type { SortValue } from "@carlnotes/contracts/pagination"
import type { ScanCalendarEstimate as Estimate, ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { type ComponentType, type ReactNode, useState } from "react"
import { toCentsLabel } from "../lib/labels"
import {
	SCAN_CALENDAR_BREAKDOWN_COLUMNS,
	SCAN_CALENDAR_BREAKDOWN_TITLE,
	SCAN_CALENDAR_BREAKDOWN_TOTAL_LABEL,
	toMonthEstimateLabel,
} from "../lib/scanCalendarCopy"
import type { TableColumn } from "./DataTable"

// one breakdown row: a Topic's name with its estimate
export type ScanCalendarEstimateRow = Estimate["topics"][number] & { topicName: string }

// each app's elements: the card's button, the breakdown's dialog or sheet, and the app's sorted table
export type ScanCalendarEstimateElements = {
	Button: ComponentType<{ children: string; onPress: () => void }>
	Breakdown: ComponentType<{ title: string; onClose: () => void; children: ReactNode }>
	Table: ComponentType<{
		rows: ScanCalendarEstimateRow[]
		columns: TableColumn<ScanCalendarEstimateRow>[]
		valueByKey: Record<string, (row: ScanCalendarEstimateRow) => SortValue>
		getRowId: (row: ScanCalendarEstimateRow) => string
	}>
}

// the sort value of each column
const SORT_VALUE_BY_COLUMN: Record<string, (row: ScanCalendarEstimateRow) => SortValue> = {
	topic: (row) => row.topicName,
	spent: (row) => row.monthCostCents,
	scheduledLeft: (row) => row.scheduledLeftCount,
	estimate: (row) => row.monthEstimateCents,
}

/**
 * Shows the month's estimate on the schedule card and opens its breakdown, or nothing for a user who pays for no Topic.
 */
export function ScanCalendarEstimate({
	estimate,
	topics,
	elements: { Button, Breakdown, Table },
}: {
	estimate: Estimate | null
	topics: ScanCalendarTopic[]
	elements: ScanCalendarEstimateElements
}) {
	const [isBreakdownOpen, setIsBreakdownOpen] = useState(false)
	if (!estimate) {
		return null
	}

	// the rows with their Topics' names, and the columns with the total under them
	const topicNames = new Map(topics.map((topic) => [topic.id, topic.name]))
	const breakdownRows = estimate.topics.map((topicEstimate) => ({
		...topicEstimate,
		topicName: topicNames.get(topicEstimate.topicId) ?? "",
	}))
	const columns = toBreakdownColumns(estimate)
	return (
		<>
			<Button onPress={() => setIsBreakdownOpen(true)}>{toMonthEstimateLabel(estimate.monthEstimateCents)}</Button>
			{isBreakdownOpen && (
				<Breakdown title={SCAN_CALENDAR_BREAKDOWN_TITLE} onClose={() => setIsBreakdownOpen(false)}>
					<Table
						rows={breakdownRows}
						columns={columns}
						valueByKey={SORT_VALUE_BY_COLUMN}
						getRowId={(row) => row.topicId}
					/>
				</Breakdown>
			)}
		</>
	)
}

// the breakdown's columns, each with its part of the total. the widths fit a 375-point phone's sheet
function toBreakdownColumns(estimate: Estimate): TableColumn<ScanCalendarEstimateRow>[] {
	const scheduledLeftCount = estimate.topics.reduce((total, row) => total + row.scheduledLeftCount, 0)
	return [
		{
			key: "topic",
			label: SCAN_CALENDAR_BREAKDOWN_COLUMNS.topic,
			width: 96,
			isSortable: true,
			render: (row) => row.topicName,
			footer: SCAN_CALENDAR_BREAKDOWN_TOTAL_LABEL,
		},
		{
			key: "spent",
			label: SCAN_CALENDAR_BREAKDOWN_COLUMNS.spent,
			width: 76,
			isSortable: true,
			render: (row) => toCentsLabel(row.monthCostCents),
			footer: toCentsLabel(estimate.monthCostCents),
		},
		{
			key: "scheduledLeft",
			label: SCAN_CALENDAR_BREAKDOWN_COLUMNS.scheduledLeft,
			width: 76,
			isSortable: true,
			render: (row) => String(row.scheduledLeftCount),
			footer: String(scheduledLeftCount),
		},
		{
			key: "estimate",
			label: SCAN_CALENDAR_BREAKDOWN_COLUMNS.estimate,
			width: 92,
			isSortable: true,
			render: (row) => toCentsLabel(row.monthEstimateCents),
			footer: toCentsLabel(estimate.monthEstimateCents),
		},
	]
}
