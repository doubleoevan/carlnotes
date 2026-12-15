// Weekly inspection totals and their model calls in the admin console.
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import type { TableColumn } from "@carlnotes/core/components/DataTable"
import { toCentsLabel, toMonthDayLabel, toSharePercentLabel } from "@carlnotes/core/lib/labels"
import { visitAction } from "@carlnotes/core/lib/visitActions"
import { useState } from "react"
import { DataTable } from "@/components/table/DataTable"
import { SubtableCountButton } from "@/components/table/SubtableCountButton"
import { InspectionWeekDetails } from "./InspectionWeekDetails"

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
	// Keep the expanded week visible even when the parent table has scrolled sideways.
	const [openInspectionWeek, setOpenInspectionWeek] = useState<string | null>(null)
	const inspectionWeekColumns = INSPECTION_WEEK_COLUMNS.map((inspectionWeekColumn) =>
		inspectionWeekColumn.key !== "inspections"
			? inspectionWeekColumn
			: {
					...inspectionWeekColumn,
					render: (inspectionWeek: AdminInspectionWeekRow) => (
						<SubtableCountButton
							count={inspectionWeek.inspectionCount}
							isOpen={openInspectionWeek === inspectionWeekKey(inspectionWeek)}
							ariaLabel={`Show ${INSPECTION_KIND_NAMES[inspectionWeek.inspectionKind]} inspections for the week of ${inspectionWeek.weekStart}`}
							onClick={() => {
								visitAction("visit_admin_action", {
									action: "inspectionWeek",
									isOpen: openInspectionWeek !== inspectionWeekKey(inspectionWeek),
								})
								setOpenInspectionWeek(
									openInspectionWeek === inspectionWeekKey(inspectionWeek) ? null : inspectionWeekKey(inspectionWeek),
								)
							}}
						/>
					),
				},
	)
	return (
		<DataTable
			className="@container"
			rows={inspectionWeeks}
			columns={inspectionWeekColumns}
			valueByKey={INSPECTION_WEEK_SORT_VALUES}
			initialSort={{ key: "week", isDescending: true }}
			getRowId={inspectionWeekKey}
			renderDetails={(inspectionWeek) =>
				openInspectionWeek === inspectionWeekKey(inspectionWeek) && (
					<div className="sticky left-4 w-[100cqw]">
						<InspectionWeekDetails week={inspectionWeek} />
					</div>
				)
			}
		/>
	)
}

function inspectionWeekKey(inspectionWeek: AdminInspectionWeekRow): string {
	return `${inspectionWeek.inspectionKind}/${inspectionWeek.weekStart}`
}

// a share as a whole percent, or a dash for a week with nothing to count
function toShareLabel(findingShare: number | null): string {
	return findingShare === null ? "—" : toSharePercentLabel(findingShare)
}
