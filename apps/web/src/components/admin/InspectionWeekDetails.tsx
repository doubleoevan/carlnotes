import { fetchAdminInspections } from "@carlnotes/client/billingClient"
import type { AdminInspectionRow, AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import type { TableColumn } from "@carlnotes/core/components/DataTable"
import { toCentsLabel } from "@carlnotes/core/lib/labels"
import { ChevronDown } from "lucide-react"
import { useEffect, useState } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { DataTable } from "@/components/table/DataTable"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { SUBTABLE_CARD_CLASS } from "@/lib/tableClasses"
import { InspectionCallDetails } from "./InspectionCallDetails"
import { InspectionRepositoryDetails } from "./InspectionRepositoryDetails"

// Match the UTC boundaries the parent table uses.
const startLabel = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
	second: "2-digit",
	timeZone: "UTC",
})
const statusLabels = { succeeded: "Completed", failed: "Failed", running: "Running", stopped: "Stopped" }
const triggerLabels = { creation: "First", manual: "Manual", scheduled: "Scheduled" }
const inspectionLabel = (row: AdminInspectionRow): string => row.topicName || `Inspection ${row.id.slice(0, 8)}`

// Sort on cents and the start instant before formatting.
const sortValues = {
	inspection: inspectionLabel,
	cost: (row: AdminInspectionRow) => row.costCents,
	started: (row: AdminInspectionRow) => row.startedAt,
	read: (row: AdminInspectionRow) => row.readMode,
	status: (row: AdminInspectionRow) => row.status,
}

/** List every inspection, including starts from before call tracking. */
export function InspectionWeekDetails({ week }: { week: AdminInspectionWeekRow }) {
	// The parent mounts one keyed subtable per week. A closed week cannot replace the next week's rows.
	const [rows, setRows] = useState<AdminInspectionRow[] | null>(null)
	const [failed, setFailed] = useState(false)
	const [openInspectionId, setOpenInspectionId] = useState<string | null>(null)
	useEffect(() => {
		let current = true
		fetchAdminInspections(week).then(
			(result) => {
				if (current) {
					setRows(result)
				}
			},
			() => {
				if (current) {
					setFailed(true)
				}
			},
		)
		return () => {
			current = false
		}
	}, [week])

	// Empty call history never hides an inspection or its recorded cost.
	if (failed) {
		return <p role="alert">Couldn’t load inspections. Close and reopen the week to try again.</p>
	}
	if (!rows) {
		return <p role="status">Loading inspections…</p>
	}
	if (!rows.length) {
		return <p>No inspections for this week.</p>
	}

	// Only the expanded inspection fetches model calls.
	const columns: TableColumn<AdminInspectionRow>[] = [
		{
			key: "inspection",
			label: "Inspection",
			width: 192,
			render: (row) => (
				<Tooltip>
					<TooltipTrigger asChild>
						<button
							type="button"
							aria-expanded={openInspectionId === row.id}
							aria-label={`Show model calls for ${inspectionLabel(row)}, ${startLabel.format(new Date(row.startedAt))} UTC`}
							onClick={() => setOpenInspectionId(openInspectionId === row.id ? null : row.id)}
							className={`${STANDALONE_LINK_CLASS} flex w-full items-center gap-1 text-left`}
						>
							{inspectionLabel(row)}
							<ChevronDown
								aria-hidden="true"
								className={`size-3.5 shrink-0 transition-transform ${openInspectionId === row.id ? "rotate-180" : ""}`}
							/>
						</button>
					</TooltipTrigger>
					<TooltipContent
						aria-label="Expand the inspection for GitHub links and model calls"
						className="max-w-[min(24rem,85vw)] wrap-anywhere text-left text-pretty"
						collisionPadding={12}
					>
						<InspectionRepositoryDetails inspectionId={row.id} />
					</TooltipContent>
				</Tooltip>
			),
		},
		{ key: "cost", label: "Cost", width: 92, render: (row) => toCentsLabel(row.costCents) },
		{ key: "started", label: "Started (UTC)", width: 170, render: (row) => startLabel.format(new Date(row.startedAt)) },
		{ key: "read", label: "Read", width: 120, render: (row) => `${triggerLabels[row.trigger]} · ${row.readMode}` },
		{ key: "status", label: "Status", width: 102, render: (row) => statusLabels[row.status] },
	]
	return (
		<DataTable
			rows={rows}
			columns={columns}
			valueByKey={sortValues}
			className={`${SUBTABLE_CARD_CLASS} @container [&_table]:min-w-[42rem]!`}
			initialSort={{ key: "started", isDescending: true }}
			getRowId={(row) => row.id}
			renderDetails={(row) =>
				openInspectionId === row.id && <InspectionCallDetails week={week} inspectionId={row.id} />
			}
		/>
	)
}
