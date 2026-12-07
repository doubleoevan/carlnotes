// the admin console's Inspections section table: one row for each inspection kind and UTC week, newest first, with the
// Inspections started, their cost, and the false positive and confirmed fixed shares

import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import type { TableColumn } from "@carlnotes/core/components/DataTable"
import { toCentsLabel, toMonthDayLabel, toSharePercentLabel } from "@carlnotes/core/lib/labels"
import { DataTable } from "@/components/table/DataTable"

// the columns: the week, the kind, the Inspections started, the cost, and the two shares
const INSPECTION_WEEK_COLUMNS: TableColumn<AdminInspectionWeekRow>[] = [
	{
		key: "week",
		label: "Week of",
		width: 96,
		tooltip: "A UTC week, from Monday 00:00 UTC",
		render: (inspectionWeek) => toMonthDayLabel(inspectionWeek.weekStart, { timeZone: "UTC" }),
	},
	{
		key: "kind",
		label: "Kind",
		width: 120,
		render: (inspectionWeek) => INSPECTION_KIND_NAMES[inspectionWeek.inspectionKind],
	},
	{
		key: "inspections",
		label: "Inspections",
		width: 96,
		tooltip: "The Inspections started that week, whatever their status",
		render: (inspectionWeek) => inspectionWeek.inspectionCount,
	},
	{
		key: "cost",
		label: "Cost",
		width: 96,
		tooltip: "What the Inspections started that week cost",
		render: (inspectionWeek) => toCentsLabel(inspectionWeek.costCents),
	},
	{
		key: "falsePositives",
		label: "False positives",
		width: 120,
		tooltip: "Of the findings first reported that week, the share now dismissed as a false positive",
		render: (inspectionWeek) => toShareLabel(inspectionWeek.falsePositiveShare),
	},
	{
		key: "confirmedFixed",
		label: "Confirmed fixed",
		width: 120,
		tooltip: "Of the findings first reported that week, the share an Inspection now has as fixed",
		render: (inspectionWeek) => toShareLabel(inspectionWeek.confirmedFixedShare),
	},
]

// each column's sort value
const INSPECTION_WEEK_SORT_VALUES = {
	week: (inspectionWeek: AdminInspectionWeekRow) => inspectionWeek.weekStart,
	kind: (inspectionWeek: AdminInspectionWeekRow) => inspectionWeek.inspectionKind,
	inspections: (inspectionWeek: AdminInspectionWeekRow) => inspectionWeek.inspectionCount,
	cost: (inspectionWeek: AdminInspectionWeekRow) => inspectionWeek.costCents,
	falsePositives: (inspectionWeek: AdminInspectionWeekRow) => inspectionWeek.falsePositiveShare,
	confirmedFixed: (inspectionWeek: AdminInspectionWeekRow) => inspectionWeek.confirmedFixedShare,
}

/**
 * Renders the Inspections section's weeks, newest first. A week with no finding to count shows no share.
 */
export function InspectionWeeksTable({ inspectionWeeks }: { inspectionWeeks: AdminInspectionWeekRow[] }) {
	return (
		<DataTable
			rows={inspectionWeeks}
			columns={INSPECTION_WEEK_COLUMNS}
			valueByKey={INSPECTION_WEEK_SORT_VALUES}
			initialSort={{ key: "week", isDescending: true }}
			getRowId={(inspectionWeek) => `${inspectionWeek.inspectionKind}/${inspectionWeek.weekStart}`}
		/>
	)
}

// a share as a whole percent, or a dash for a week with nothing to count
function toShareLabel(share: number | null): string {
	return share === null ? "—" : toSharePercentLabel(share)
}
