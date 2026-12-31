import { ROOT_MODULE_PATH, toMegabyteText } from "@carlnotes/contracts/inspections"
import type { InspectionWorkspaces } from "../hooks/useInspectionWorkspaces"
import { REPOSITORY_ACTIONS_COPY } from "../lib/inspectionRepositoryActions"
import { toInspectionOverageLabel } from "../lib/labels"
import {
	inspectionPriceText,
	NEW_INSPECTION_COPY,
	toInspectionEstimateLabel,
	toModuleLabel,
} from "../lib/newInspection"
import { useVisitAction } from "../lib/visitActions"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"

// each app's lines, estimate, row, workspaces table, and module rows, the new inspection dialog's own
export type InspectionWorkspacesSectionElements = Pick<
	NewInspectionDialogElements,
	"Line" | "Estimate" | "Row" | "ModuleTable" | "ModuleRow" | "AiModelSelect"
>

// the workspaces, the pick, its total, its estimate, the read under way, its refusal, and the switch of one workspace
type InspectionWorkspacesSectionWorkspaces = Pick<
	InspectionWorkspaces,
	"modules" | "modulePaths" | "pickTotal" | "estimateCents" | "isPending" | "errorLine" | "togglePath" | "modelChoice"
> & { overBudgetCents?: number; estimateLowCents?: number; estimateHighCents?: number }

/**
 * A repository's workspaces: the read under way or its refusal, the table of workspaces with their sizes and switches,
 * and under it the estimate, or the whole repository's line if none is picked, with the pick's size against the limit
 * at the right.
 */
export function InspectionWorkspacesSection({
	workspaces: {
		modules,
		modulePaths,
		pickTotal,
		estimateCents,
		estimateLowCents,
		estimateHighCents,
		overBudgetCents,
		isPending,
		errorLine,
		togglePath,
		modelChoice,
	},
	isDisabled,
	elements: { Line, Estimate, Row, ModuleTable, ModuleRow, AiModelSelect },
}: {
	workspaces: InspectionWorkspacesSectionWorkspaces
	isDisabled: boolean
	elements: InspectionWorkspacesSectionElements
}) {
	// Count each price the reader sees in either form without recording the selection.
	useVisitAction("visit_inspection_estimate_shown", isPending ? null : estimateCents)
	// the row's start: the estimate, or the whole repository if none is picked
	const wholeRepositoryLine =
		modules.length > 0 && modulePaths.length === 0 && REPOSITORY_ACTIONS_COPY.wholeRepositoryLine
	const startLine =
		estimateCents !== null ? (
			<Estimate
				label={toInspectionEstimateLabel(estimateCents)}
				priceText={inspectionPriceText({ estimateCents, estimateLowCents, estimateHighCents })}
			/>
		) : (
			wholeRepositoryLine && <Line tone="muted" text={wholeRepositoryLine} />
		)
	return (
		<>
			{/* the read under way, and a refusal or failure */}
			{isPending && <Line tone="muted" text={NEW_INSPECTION_COPY.previewingInspectionAction} />}
			{errorLine && <Line tone="error" text={errorLine} />}

			{/* each workspace with its size, switched on if picked */}
			{modules.length > 0 && (
				<ModuleTable
					title={NEW_INSPECTION_COPY.pickerTitle}
					workspaceLabel={NEW_INSPECTION_COPY.workspaceColumn}
					sizeLabel={NEW_INSPECTION_COPY.sizeColumn}
					pickLabel={NEW_INSPECTION_COPY.pickColumn}
				>
					{modules.map((module) => (
						<ModuleRow
							key={module.path}
							label={toModuleLabel(module.path)}
							isPath={module.path !== ROOT_MODULE_PATH}
							sizeText={toMegabyteText(module.inspectableBytes)}
							isPicked={modulePaths.includes(module.path)}
							isDisabled={isDisabled}
							onToggle={() => togglePath(module.path)}
						/>
					))}
				</ModuleTable>
			)}

			{/* under the table, the row's start, and the pick's size against the limit at the right */}
			{(pickTotal || modules.length > 0) && (
				<Row start={startLine} end={pickTotal && <Line tone="muted" text={pickTotal.totalText} />} />
			)}
			{!!overBudgetCents && estimateCents !== null && (
				<Line tone="muted" text={toInspectionOverageLabel(overBudgetCents)} />
			)}
			{pickTotal?.isOverLimit && <Line tone="muted" text={NEW_INSPECTION_COPY.pickerOverLimit} />}
			{modelChoice && (
				<AiModelSelect
					label={NEW_INSPECTION_COPY.aiModelLabel}
					{...modelChoice.field}
					isDisabled={isDisabled || !!modelChoice.isDisabled}
					onChange={(value) => {
						const choice = modelChoice.field.options.find((option) => option.value === value && !option.isDisabled)
						if (choice && !isDisabled && !modelChoice.isDisabled && choice.value !== modelChoice.field.value) {
							modelChoice.onChange(choice.value)
						}
					}}
				/>
			)}
		</>
	)
}
