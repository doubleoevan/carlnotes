import { fetchAdminInspections } from "@carlnotes/client/billingClient"
import type { AdminInspectionRow, AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { INSPECTION_KIND_NAMES } from "@carlnotes/contracts/inspections"
import type { TableColumn } from "@carlnotes/core/components/DataTable"
import { toCentsLabel } from "@carlnotes/core/lib/labels"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/primitives/dialog"
import { DataTable } from "@/components/table/DataTable"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { SUBTABLE_CARD_CLASS } from "@/lib/tableClasses"
import { InspectionCallDetails } from "./InspectionCallDetails"

// match the UTC boundaries the parent table uses
const inspectionStartFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
	second: "2-digit",
	timeZone: "UTC",
})
const inspectionStatusLabels = { succeeded: "Completed", failed: "Failed", running: "Running", stopped: "Stopped" }
const inspectionTriggerLabels = { creation: "First", manual: "Manual", scheduled: "Scheduled" }
const inspectionLabel = (inspectionRow: AdminInspectionRow): string =>
	inspectionRow.topicName || `Inspection ${inspectionRow.id.slice(0, 8)}`

// sort on cents and the start instant before formatting
const inspectionSortValues = {
	inspection: inspectionLabel,
	cost: (inspectionRow: AdminInspectionRow) => inspectionRow.costCents,
	started: (inspectionRow: AdminInspectionRow) => inspectionRow.startedAt,
	read: (inspectionRow: AdminInspectionRow) => inspectionRow.readMode,
	status: (inspectionRow: AdminInspectionRow) => inspectionRow.status,
}

/**
 * Lists the week's Inspections and opens the selected run in a dialog.
 */
export function InspectionWeekDetails({ week: inspectionWeek }: { week: AdminInspectionWeekRow }) {
	// ignore late results when an admin switches weeks
	const [inspectionRows, setInspectionRows] = useState<AdminInspectionRow[] | null>(null)
	const [nextCursor, setNextCursor] = useState<string | null>(null)
	const [isLoadingMoreInspections, setIsLoadingMoreInspections] = useState(false)
	const [hasInspectionLoadFailed, setInspectionLoadFailed] = useState(false)
	const [openInspectionId, setOpenInspectionId] = useState<string | null>(null)
	const currentWeekRef = useRef(inspectionWeek)
	useEffect(() => {
		currentWeekRef.current = inspectionWeek
		let isInspectionRequestCurrent = true
		fetchAdminInspections(inspectionWeek).then(
			(inspectionsPage) => {
				if (isInspectionRequestCurrent) {
					setInspectionRows(inspectionsPage.inspections)
					setNextCursor(inspectionsPage.nextCursor)
				}
			},
			() => {
				if (isInspectionRequestCurrent) {
					setInspectionLoadFailed(true)
				}
			},
		)
		return () => {
			isInspectionRequestCurrent = false
		}
	}, [inspectionWeek])

	// add the week's next page under the loaded rows. a failed page keeps them and leaves the button to try again
	async function handleShowMoreClick(cursor: string): Promise<void> {
		setIsLoadingMoreInspections(true)
		try {
			const inspectionsPage = await fetchAdminInspections(inspectionWeek, cursor)
			if (currentWeekRef.current === inspectionWeek) {
				setInspectionRows((loadedRows) => [...(loadedRows ?? []), ...inspectionsPage.inspections])
				setNextCursor(inspectionsPage.nextCursor)
			}
		} catch {
			toast.error("Couldn’t load more inspections. Try again.")
		} finally {
			setIsLoadingMoreInspections(false)
		}
	}

	// keep starts and costs visible even without call history
	if (hasInspectionLoadFailed) {
		return <p role="alert">Couldn’t load inspections. Close and reopen the week to try again.</p>
	}
	if (!inspectionRows) {
		return <p role="status">Loading inspections…</p>
	}
	if (!inspectionRows.length) {
		return <p>No inspections for this week.</p>
	}

	// use the current row so a refresh cannot leave a removed Inspection open
	const selectedInspection = inspectionRows.find((inspectionRow) => inspectionRow.id === openInspectionId)
	const inspectionColumns: TableColumn<AdminInspectionRow>[] = [
		{
			key: "inspection",
			label: "Inspection",
			width: 192,
			render: (inspectionRow) => (
				<button
					type="button"
					aria-haspopup="dialog"
					aria-label={`${inspectionLabel(inspectionRow)}, ${inspectionStartFormatter.format(new Date(inspectionRow.startedAt))} UTC, inspection details`}
					onClick={() => setOpenInspectionId(inspectionRow.id)}
					className={`${STANDALONE_LINK_CLASS} min-h-6 cursor-pointer text-left wrap-anywhere`}
				>
					{inspectionLabel(inspectionRow)}
				</button>
			),
		},
		{ key: "cost", label: "Cost", width: 92, render: (inspectionRow) => toCentsLabel(inspectionRow.costCents) },
		{
			key: "started",
			label: "Started (UTC)",
			width: 170,
			render: (inspectionRow) => inspectionStartFormatter.format(new Date(inspectionRow.startedAt)),
		},
		{
			key: "read",
			label: "Read",
			width: 120,
			render: (inspectionRow) => `${inspectionTriggerLabels[inspectionRow.trigger]} · ${inspectionRow.readMode}`,
		},
		{
			key: "status",
			label: "Status",
			width: 102,
			render: (inspectionRow) => inspectionStatusLabels[inspectionRow.status],
		},
	]
	// show sample counts independently of the number of Inspections in the week
	const weekMeasurements = inspectionWeek.measurements ?? []
	return (
		<div className="grid min-w-0 gap-3 p-3">
			{/* weekly averages and sample counts */}
			{weekMeasurements.length > 0 && (
				<DataTable
					rows={weekMeasurements}
					columns={[
						{
							key: "name",
							label: "Measurement",
							width: 192,
							render: (weekMeasurement) => measurementLabel(weekMeasurement.name),
						},
						{
							key: "mean",
							label: "Mean",
							width: 120,
							render: (weekMeasurement) =>
								weekMeasurement.samples
									? weekMeasurement.mean.toLocaleString("en-US", {
											maximumFractionDigits: 2,
										})
									: "—",
						},
						{
							key: "unit",
							label: "Unit",
							width: 80,
							render: (weekMeasurement) =>
								weekMeasurement.name.endsWith("Bytes")
									? "bytes"
									: weekMeasurement.name.endsWith("Ms") ||
											[
												"pinning",
												"snapshotting",
												"reading",
												"finding",
												"comparing",
												"recording",
												"rendering",
												"email",
											].includes(weekMeasurement.name)
										? "ms"
										: "count",
						},
						{ key: "samples", label: "Samples", width: 90, render: (weekMeasurement) => weekMeasurement.samples },
					]}
					valueByKey={{
						name: (weekMeasurement) => weekMeasurement.name,
						mean: (weekMeasurement) => weekMeasurement.mean,
						samples: (weekMeasurement) => weekMeasurement.samples,
					}}
					className={`${SUBTABLE_CARD_CLASS} [&_table]:min-w-[34rem]!`}
					initialSort={{ key: "name", isDescending: false }}
					getRowId={(weekMeasurement) => weekMeasurement.name}
				/>
			)}
			{/* individual inspections */}
			<DataTable
				rows={inspectionRows}
				columns={inspectionColumns}
				valueByKey={inspectionSortValues}
				className={`${SUBTABLE_CARD_CLASS} [&_table]:min-w-[42rem]!`}
				initialSort={{ key: "started", isDescending: true }}
				getRowId={(inspectionRow) => inspectionRow.id}
			/>
			{/* the week's older inspections */}
			{nextCursor && (
				<Button
					variant="ghost"
					size="sm"
					className="justify-self-start"
					disabled={isLoadingMoreInspections}
					onClick={() => handleShowMoreClick(nextCursor)}
				>
					Show more inspections
				</Button>
			)}
			{/* selected inspection */}
			{selectedInspection && (
				<Dialog open onOpenChange={() => setOpenInspectionId(null)}>
					<DialogContent className="grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-xl">
						{/* identify the run even when the same topic appears more than once */}
						<div className="min-w-0 space-y-1.5 wrap-anywhere">
							<DialogTitle>{inspectionLabel(selectedInspection)}</DialogTitle>
							<DialogDescription>
								{INSPECTION_KIND_NAMES[inspectionWeek.inspectionKind]} ·{" "}
								{inspectionStartFormatter.format(new Date(selectedInspection.startedAt))} UTC
							</DialogDescription>
						</div>
						{/* keep the close control in reach while scrolling through calls */}
						<InspectionCallDetails
							key={selectedInspection.id}
							week={inspectionWeek}
							inspectionId={selectedInspection.id}
						/>
					</DialogContent>
				</Dialog>
			)}
		</div>
	)
}

// leave units to the next column
function measurementLabel(measurementKey: string): string {
	const measurementTitle = measurementKey
		.replace(/Bytes$/, "Memory")
		.replace(/Ms$/, "")
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replaceAll("_", " ")
		.toLowerCase()
	return measurementTitle.charAt(0).toUpperCase() + measurementTitle.slice(1)
}
