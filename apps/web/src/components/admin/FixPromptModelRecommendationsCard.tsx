// The admin table of model recommendations and its editor for one fix size.
import {
	sendDeleteFixPromptModelRecommendation,
	sendFixPromptModelRecommendation,
} from "@carlnotes/client/billingClient"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import {
	type FixPromptModelRecommendationRow,
	fixPromptModelRecommendationPayload,
} from "@carlnotes/contracts/fixPrompts"
import { type InspectionFixEffort, inspectionFixEfforts } from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_KIND_NAMES, INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import type { ConfirmationCopy } from "@carlnotes/core/lib/confirmationCopy"
import { toDateLabel } from "@carlnotes/core/lib/labels"
import { cn } from "@carlnotes/nightshift/classNames"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/primitives/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/primitives/dialog"
import { Input } from "@/components/primitives/input"
import { Label } from "@/components/primitives/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { TableCard } from "@/components/table/TableCard"
import { useConfirmDialog } from "@/hooks/useConfirmDialog"
import { TABLE_CLASS, TABLE_HEAD_CLASS, TABLE_SCROLL_CLASS } from "@/lib/tableClasses"

// each fix effort's name in its picker
const FIX_EFFORT_NAMES: Record<InspectionFixEffort, string> = { small: "Small", medium: "Medium", large: "Large" }

// a row's fields as typed, the position as its text
type ModelRecommendationDraft = {
	inspectionKind: InspectionKind
	caseName: string
	fixEffort: InspectionFixEffort
	positionText: string
	codingAgent: string
	modelName: string
	modelEffortName: string
	note: string
}

type FixPromptModelRecommendationsCardProps = {
	rows: FixPromptModelRecommendationRow[]
	onSaved: () => void
}

/** Shows all fix sizes together so admins can compare recommendations before editing one. */
export function FixPromptModelRecommendationsCard({ rows, onSaved }: FixPromptModelRecommendationsCardProps) {
	// Only mount the form while adding a new recommendation or editing a saved row.
	const [editing, setEditing] = useState<FixPromptModelRecommendationRow | "new" | null>(null)
	const { confirm, confirmDialog } = useConfirmDialog()
	const editedRow = editing === "new" ? null : editing

	// delete the stored row, then toast and reload
	async function handleDelete(storedRow: FixPromptModelRecommendationRow): Promise<void> {
		try {
			await sendDeleteFixPromptModelRecommendation(storedRow.id)
			toast(`${storedRow.codingAgent} line deleted.`)
			onSaved()
		} catch (error) {
			console.error("fix prompt model recommendation delete failed", error)
			toast.error(`${storedRow.codingAgent} line didn't delete.`)
		}
	}

	return (
		<TableCard>
			<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
				<p className="text-sm text-muted-foreground">
					The Fix Prompt dialog and MCP use these recommendations. Issues without an estimate use the large fix
					settings.
				</p>
				<Button size="sm" onClick={() => setEditing("new")}>
					<Plus className="size-4" /> Add
				</Button>
			</div>
			{/* Keep the model visible as the remaining columns scroll on a phone. */}
			<div className={TABLE_SCROLL_CLASS}>
				<table
					aria-label="Inspection Recommendations"
					className={cn(TABLE_CLASS, "min-w-4xl [&_td]:py-2 [&_td]:pr-4 [&_th]:py-2 [&_th]:pr-4 [&_th]:font-normal")}
				>
					<thead className={TABLE_HEAD_CLASS}>
						<tr>
							{[
								"Model",
								"Fix size",
								"Coding agent",
								"Reasoning effort",
								"Kind",
								"Case",
								"Position",
								"Last saved",
								"Actions",
							].map((label) => (
								<th key={label} scope="col" className="whitespace-nowrap first:pl-4">
									{label}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.id} className="[&:not(:last-child)>td]:border-b">
								<td className="pl-4">
									<span className="font-medium">{row.modelName}</span>
									{row.note && <p className="text-xs text-muted-foreground">{row.note}</p>}
								</td>
								<td>{FIX_EFFORT_NAMES[row.fixEffort]}</td>
								<td className="wrap-anywhere">{row.codingAgent}</td>
								<td className="wrap-anywhere">{row.modelEffortName}</td>
								<td className="capitalize">{row.inspectionKind}</td>
								<td>{row.caseName}</td>
								<td>{row.position}</td>
								<td>
									{toDateLabel(row.updatedAt)}
									{row.updatedByUsername && (
										<p className="text-xs text-muted-foreground wrap-anywhere">{row.updatedByUsername}</p>
									)}
								</td>
								<td>
									<div className="flex items-center gap-1">
										<Button
											variant="ghost"
											size="icon"
											aria-label={`Edit ${row.modelName} for ${row.fixEffort} fixes`}
											onClick={() => setEditing(row)}
										>
											<Pencil className="size-4" />
										</Button>
										<Button
											variant="ghost"
											size="icon"
											aria-label={`Delete ${row.modelName} for ${row.fixEffort} fixes`}
											onClick={() => confirm(toDeleteConfirmation(row), () => handleDelete(row))}
										>
											<Trash2 className="size-4" />
										</Button>
									</div>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{rows.length === 0 && <p className="py-2 text-sm text-muted-foreground">No recommendations yet.</p>}
			{editing && (
				<Dialog open onOpenChange={() => setEditing(null)}>
					<DialogContent>
						<DialogTitle>{editedRow ? "Edit recommendation" : "Add recommendation"}</DialogTitle>
						<DialogDescription>
							Fix size describes the work involved. Reasoning effort tells the agent how much to think. Position sets
							the order in this table.
						</DialogDescription>
						<ModelRecommendationForm
							row={editedRow}
							draftDefaults={editedRow ? toRowDraft(editedRow) : toNewRowDraft(rows)}
							onSaved={() => {
								// Close only after the server accepts the change.
								setEditing(null)
								onSaved()
							}}
						/>
					</DialogContent>
				</Dialog>
			)}
			{confirmDialog}
		</TableCard>
	)
}

type ModelRecommendationFormProps = {
	row: FixPromptModelRecommendationRow | null
	draftDefaults: ModelRecommendationDraft
	onSaved: () => void
}

// Edit one model or add a recommendation.
function ModelRecommendationForm({ row, draftDefaults, onSaved }: ModelRecommendationFormProps) {
	// the typed fields, the field ids, and the cases of the picked kind
	const [draft, setDraft] = useState(draftDefaults)
	const fieldIdPrefix = `model-recommendation-${row?.id ?? "new"}`
	const caseNames = Object.keys(INSPECTION_KINDS[draft.inspectionKind].fixPromptCases)

	// set one typed field
	function setDraftField(
		field: Exclude<keyof ModelRecommendationDraft, "inspectionKind" | "fixEffort">,
		value: string,
	): void {
		setDraft((currentDraft) => ({ ...currentDraft, [field]: value }))
	}

	// a picked fix effort, kept as the one before if the picker sends another value
	function handleFixEffortChange(fixEffortName: string): void {
		const fixEffort = inspectionFixEfforts.find((knownFixEffort) => knownFixEffort === fixEffortName) ?? draft.fixEffort
		setDraft((currentDraft) => ({ ...currentDraft, fixEffort }))
	}

	// a picked kind takes its first case
	function handleInspectionKindChange(inspectionKindName: string): void {
		const inspectionKind = inspectionKinds.find((knownKind) => knownKind === inspectionKindName) ?? draft.inspectionKind
		const [caseName = ""] = Object.keys(INSPECTION_KINDS[inspectionKind].fixPromptCases)
		setDraft((currentDraft) => ({ ...currentDraft, inspectionKind, caseName }))
	}

	// add or save the row, then toast and reload
	async function handleSubmit(): Promise<void> {
		// keep back a row that the api's own checks would refuse
		const payloadResult = fixPromptModelRecommendationPayload.safeParse(toPayloadInput(draft))
		if (!payloadResult.success) {
			toast.error("A line needs a whole number position of 0 or more, and a coding agent, model, and reasoning effort.")
			return
		}

		// the write, or the reason the api refused it
		const lineLabel = `${payloadResult.data.codingAgent} line`
		const rejection = await sendFixPromptModelRecommendation({ id: row?.id ?? null, payload: payloadResult.data })
		if (rejection) {
			toast.error(`${lineLabel} didn't save: ${rejection}.`)
			return
		}
		toast(row ? `${lineLabel} saved.` : `${lineLabel} added.`)
		onSaved()
	}

	return (
		<form
			className="space-y-4"
			onSubmit={(event) => {
				// save without navigating
				event.preventDefault()
				void handleSubmit()
			}}
		>
			<div className="grid grid-cols-2 gap-3">
				{/* the kind, the case, and the fix effort the line belongs to */}
				<ModelRecommendationField id={`${fieldIdPrefix}-kind`} label="Kind">
					<Select value={draft.inspectionKind} onValueChange={handleInspectionKindChange}>
						<SelectTrigger id={`${fieldIdPrefix}-kind`} className="bg-card w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{inspectionKinds.map((inspectionKind) => (
								<SelectItem key={inspectionKind} value={inspectionKind}>
									{INSPECTION_KIND_NAMES[inspectionKind]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</ModelRecommendationField>
				<ModelRecommendationField id={`${fieldIdPrefix}-case`} label="Case">
					<Select value={draft.caseName} onValueChange={(caseName) => setDraftField("caseName", caseName)}>
						<SelectTrigger id={`${fieldIdPrefix}-case`} className="bg-card w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{caseNames.map((caseName) => (
								<SelectItem key={caseName} value={caseName}>
									{caseName}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</ModelRecommendationField>
				<ModelRecommendationField id={`${fieldIdPrefix}-fix-effort`} label="Fix size">
					<Select value={draft.fixEffort} onValueChange={handleFixEffortChange}>
						<SelectTrigger id={`${fieldIdPrefix}-fix-effort`} className="bg-card w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{inspectionFixEfforts.map((fixEffort) => (
								<SelectItem key={fixEffort} value={fixEffort}>
									{FIX_EFFORT_NAMES[fixEffort]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</ModelRecommendationField>
				{/* the position and the model line as written */}
				<ModelRecommendationField id={`${fieldIdPrefix}-position`} label="Position">
					<Input
						id={`${fieldIdPrefix}-position`}
						type="number"
						min={0}
						step={1}
						className="bg-card"
						value={draft.positionText}
						onChange={(event) => setDraftField("positionText", event.target.value)}
					/>
				</ModelRecommendationField>
				<ModelRecommendationField id={`${fieldIdPrefix}-agent`} label="Coding agent">
					<Input
						id={`${fieldIdPrefix}-agent`}
						className="bg-card"
						placeholder="Claude Code"
						value={draft.codingAgent}
						onChange={(event) => setDraftField("codingAgent", event.target.value)}
					/>
				</ModelRecommendationField>
				<ModelRecommendationField id={`${fieldIdPrefix}-model`} label="Model">
					<Input
						id={`${fieldIdPrefix}-model`}
						className="bg-card"
						placeholder="Fable 5.2"
						value={draft.modelName}
						onChange={(event) => setDraftField("modelName", event.target.value)}
					/>
				</ModelRecommendationField>
				<ModelRecommendationField id={`${fieldIdPrefix}-effort`} label="Reasoning effort">
					<Input
						id={`${fieldIdPrefix}-effort`}
						className="bg-card"
						placeholder="high"
						value={draft.modelEffortName}
						onChange={(event) => setDraftField("modelEffortName", event.target.value)}
					/>
				</ModelRecommendationField>
				<ModelRecommendationField id={`${fieldIdPrefix}-note`} label="Note">
					<Input
						id={`${fieldIdPrefix}-note`}
						className="bg-card"
						placeholder="Optional"
						value={draft.note}
						onChange={(event) => setDraftField("note", event.target.value)}
					/>
				</ModelRecommendationField>
			</div>
			<DialogFooter>
				<Button type="submit">{row ? "Save" : "Add"}</Button>
			</DialogFooter>
		</form>
	)
}

type ModelRecommendationFieldProps = { id: string; label: string; children: ReactNode }

// one labelled field of a row
function ModelRecommendationField({ id, label, children }: ModelRecommendationFieldProps) {
	return (
		<div className="min-w-0 space-y-1.5">
			<Label htmlFor={id}>{label}</Label>
			{children}
		</div>
	)
}

// a stored row's fields as typed. a kind this build does not know reads as the first kind
function toRowDraft(row: FixPromptModelRecommendationRow): ModelRecommendationDraft {
	return {
		inspectionKind:
			inspectionKinds.find((inspectionKind) => inspectionKind === row.inspectionKind) ?? inspectionKinds[0],
		caseName: row.caseName,
		fixEffort: row.fixEffort,
		positionText: String(row.position),
		codingAgent: row.codingAgent,
		modelName: row.modelName,
		modelEffortName: row.modelEffortName,
		note: row.note ?? "",
	}
}

// a new row of the first kind, its first case, and the smallest fix effort, at the position after that fix effort's last
function toNewRowDraft(rows: FixPromptModelRecommendationRow[]): ModelRecommendationDraft {
	// the first kind, case, and fix effort, and the positions they hold
	const [inspectionKind] = inspectionKinds
	const [caseName = ""] = Object.keys(INSPECTION_KINDS[inspectionKind].fixPromptCases)
	const [fixEffort] = inspectionFixEfforts
	const fixEffortPositions = rows
		.filter((row) => row.inspectionKind === inspectionKind && row.caseName === caseName && row.fixEffort === fixEffort)
		.map((row) => row.position)

	// the position after the last, or 0 for a fix effort with no line
	const nextPosition = fixEffortPositions.length === 0 ? 0 : Math.max(...fixEffortPositions) + 1
	return {
		inspectionKind,
		caseName,
		fixEffort,
		positionText: String(nextPosition),
		codingAgent: "",
		modelName: "",
		modelEffortName: "",
		note: "",
	}
}

// the fields the payload checks, where an empty position is no number
function toPayloadInput(draft: ModelRecommendationDraft): Record<string, unknown> {
	const positionText = draft.positionText.trim()
	return { ...draft, position: positionText === "" ? Number.NaN : Number(positionText) }
}

// what deleting a stored row asks first
function toDeleteConfirmation(row: FixPromptModelRecommendationRow): ConfirmationCopy {
	return {
		title: `Delete the ${row.codingAgent} line for ${row.fixEffort} fixes at position ${row.position}?`,
		children: "The Fix Prompt dialog and the MCP result stop showing it. This can't be undone.",
		confirmLabel: "Delete line",
		cancelLabel: "Cancel",
	}
}
