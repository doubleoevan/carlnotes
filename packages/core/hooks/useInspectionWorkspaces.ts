import {
	readInspectionRepositoryModules,
	sendInspectionRepositoryModulePaths,
	sendInspectionSelectionEstimate,
} from "@carlnotes/client/inspectionClient"
import {
	DEFAULT_INSPECTION_MODEL,
	type InspectionKind,
	type ReleasedInspectionModel,
	type UnknownCase,
} from "@carlnotes/contracts/enums"
import { inspectionSelectionPrice } from "@carlnotes/contracts/inspectionEstimates"
import type { InspectionRepositoryModulesResponse } from "@carlnotes/contracts/inspectionRepositories"
import { INSPECTION_SIZE_LIMIT_BYTES, type RepositoryModule } from "@carlnotes/contracts/inspections"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toInspectionModelField } from "../lib/inspectionModelOptions"
import { REPOSITORY_ACTIONS_COPY, toModulesPicker, toModulesRefusalLine } from "../lib/inspectionRepositoryActions"
import { toModulePickTotal, toToggledModulePaths } from "../lib/newInspectionModules"

// an inspection Topic's workspaces, the pick shown, its total against the limit, the estimate of the pick, the line of
// a refusal or failure, whether the pick may not be saved, the switch of one workspace, and the save of a changed pick
export type InspectionWorkspaces = {
	modules: RepositoryModule[]
	modulePaths: string[]
	pickTotal: ReturnType<typeof toModulePickTotal>
	estimateCents: number | null
	estimateLowCents?: number
	estimateHighCents?: number
	modelChoice?: {
		field: ReturnType<typeof toInspectionModelField>
		isDisabled?: boolean
		onChange: (inspectionModel: ReleasedInspectionModel) => void
	}
	isPending: boolean
	errorLine: string | null
	isPickBlocked: boolean

	// the switch and the save
	togglePath: (path: string) => void
	savePick: () => Promise<boolean>
}

const inspectionRequests = {
	readModules: readInspectionRepositoryModules,
	estimate: sendInspectionSelectionEstimate,
	save: sendInspectionRepositoryModulePaths,
}
export type InspectionWorkspaceRequests = typeof inspectionRequests

/** Keep a draft model and workspace selection together until the editor saves the form. */
export function useInspectionWorkspaces({
	topicId,
	inspectionKind,
	isEnabled,
	requests = inspectionRequests,
}: {
	requests?: InspectionWorkspaceRequests
	topicId: string | undefined
	inspectionKind?: InspectionKind | UnknownCase | null
	isEnabled: boolean
}): InspectionWorkspaces {
	// the read for an editor, the paths the editor switched to, null until a switch, and the save's refusal line
	const queryClient = useQueryClient()
	const [pickedModel, setPickedModel] = useState<ReleasedInspectionModel>()
	const modulesQuery = useQuery({
		queryKey: ["topic-repository-modules", topicId],
		queryFn: () => requests.readModules(topicId ?? ""),
		enabled: isEnabled && topicId !== undefined,
	})
	const [pickedPaths, setPickedPaths] = useState<string[] | null>(null)
	const [sendErrorLine, setSendErrorLine] = useState<string | null>(null)

	// the modules, the saved pick, and the read's refusal, then the pick shown, its total, and the line of a failure
	const modulesPicker = toModulesPicker(modulesQuery.data)
	const modulePaths = pickedPaths ?? modulesPicker.savedPaths
	const pickTotal = isEnabled ? toModulePickTotal({ ...modulesPicker, modulePaths }) : null
	const errorLine =
		sendErrorLine ?? (modulesQuery.isError ? REPOSITORY_ACTIONS_COPY.failedLine : modulesPicker.refusalLine)

	// Apply the model and workspace pick to the measured selection.
	const measured = modulesQuery.data && !("refusal" in modulesQuery.data) ? modulesQuery.data : undefined
	const knownKind = inspectionKind === "unknown" ? null : inspectionKind
	const { modelChoice, inspectionModel, changedModel } = toModelChoice(measured, knownKind, pickedModel, setPickedModel)
	const localPrice = toLocalPrice(measured, knownKind, inspectionModel, pickTotal, pickedPaths)

	// Reconcile with the next read's actual file notes, mode, Skill reviews and history.
	const selection = inspectionModel ? { inspectionModel, modulePaths } : undefined
	const readEstimate = useQuery({
		queryKey: ["inspection-selection-estimate", topicId, selection],
		enabled: !!(isEnabled && topicId && modelChoice && selection),
		queryFn: ({ signal }) => (topicId && selection ? requests.estimate(topicId, selection, signal) : null),
		retry: false,
		gcTime: 0,
	})
	const price = readEstimate.data ?? localPrice

	// Permit an oversized selection once the read authorizes a save.
	const isPickBlocked = pickedPaths !== null && !modulesPicker.isSavable

	// Send only changed settings so a model edit leaves the workspace pick intact.
	const savePick = async (): Promise<boolean> => {
		setSendErrorLine(null)
		if (pickedPaths === null && !changedModel) {
			return true
		}

		// a refusal shows in place and stops the caller
		const saveResult = await requests.save(topicId ?? "", pickedPaths ?? undefined, changedModel)
		if ("refusal" in saveResult) {
			setSendErrorLine(toModulesRefusalLine(saveResult.refusal))
			return false
		}
		// Discard the old model and its preview when the dialog closes.
		void queryClient.invalidateQueries({ queryKey: ["topic-repository-modules", topicId] })
		queryClient.removeQueries({ queryKey: ["inspection-selection-estimate", topicId] })
		return true
	}
	return {
		// the read and the pick
		modules: modulesPicker.modules,
		modulePaths,
		pickTotal,
		modelChoice,
		...price,
		estimateCents: price?.estimateCents ?? null,
		isPending: isEnabled && modulesQuery.isPending,
		errorLine,
		isPickBlocked,

		// the switch and the save
		togglePath: (path) => setPickedPaths(toToggledModulePaths(modulesPicker.modules, modulePaths, path)),
		savePick,
	}
}

function toModelChoice(
	measured: InspectionRepositoryModulesResponse | undefined,
	inspectionKind: InspectionKind | null | undefined,
	pickedModel: ReleasedInspectionModel | undefined,
	setPickedModel: (model: ReleasedInspectionModel) => void,
): Pick<InspectionWorkspaces, "modelChoice"> & {
	inspectionModel?: ReleasedInspectionModel
	changedModel?: ReleasedInspectionModel
} {
	const inspectionModel = measured?.canEditInspectionModel && pickedModel ? pickedModel : measured?.inspectionModel
	const changedModel = inspectionModel !== measured?.inspectionModel ? inspectionModel : undefined
	const modelChoice =
		measured?.canEditInspectionModel && inspectionModel && inspectionKind
			? {
					field: toInspectionModelField({ inspectionKind, inspectionModel }),
					onChange: setPickedModel,
				}
			: undefined

	return { modelChoice, inspectionModel, changedModel }
}

function toLocalPrice(
	measured: InspectionRepositoryModulesResponse | undefined,
	inspectionKind: InspectionKind | null | undefined,
	inspectionModel: ReleasedInspectionModel | undefined,
	pickTotal: InspectionWorkspaces["pickTotal"],
	pickedPaths: string[] | null,
): ReturnType<typeof inspectionSelectionPrice> | null {
	// Reprice immediately, excluding measurements from a different model.
	return measured && inspectionKind && pickTotal
		? inspectionSelectionPrice({
				inspectionKind,
				inspectionModel: inspectionModel ?? DEFAULT_INSPECTION_MODEL,
				defaultInspectionModel: measured.defaultInspectionModel ?? DEFAULT_INSPECTION_MODEL,
				inspectableBytes:
					pickedPaths === null
						? measured.inspectableBytes
						: Math.min(INSPECTION_SIZE_LIMIT_BYTES, pickTotal.inspectableBytes),
				inspectableFileCount: pickedPaths === null ? measured.inspectableFileCount : undefined,
				canUseSharedReads: measured.canUseSharedReads,
				succeededInspectionCosts: inspectionModel !== measured.inspectionModel ? [] : measured.succeededInspectionCosts,
			})
		: null
}
