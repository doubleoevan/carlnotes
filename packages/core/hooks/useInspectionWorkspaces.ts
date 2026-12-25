import {
	readInspectionRepositoryModules,
	sendInspectionRepositoryModulePaths,
} from "@carlnotes/client/inspectionClient"
import { DEFAULT_INSPECTION_MODEL, type InspectionKind, type UnknownCase } from "@carlnotes/contracts/enums"
import { toInspectionEstimateCents } from "@carlnotes/contracts/inspectionEstimates"
import { INSPECTION_SIZE_LIMIT_BYTES, type RepositoryModule } from "@carlnotes/contracts/inspections"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { REPOSITORY_ACTIONS_COPY, toModulesPicker, toModulesRefusalLine } from "../lib/inspectionRepositoryActions"
import { toModulePickTotal, toToggledModulePaths } from "../lib/newInspectionModules"

// an inspection Topic's workspaces, the pick shown, its total against the limit, the estimate of the pick, the line of
// a refusal or failure, whether the pick may not be saved, the switch of one workspace, and the save of a changed pick
export type InspectionWorkspaces = {
	modules: RepositoryModule[]
	modulePaths: string[]
	pickTotal: ReturnType<typeof toModulePickTotal>
	estimateCents: number | null
	isPending: boolean
	errorLine: string | null
	isPickBlocked: boolean

	// the switch and the save
	togglePath: (path: string) => void
	savePick: () => Promise<boolean>
}

/**
 * Reads an inspection Topic's workspaces with their sizes at the default branch's commit and holds the editor's pick,
 * the saved pick until a switch, with the pick's estimate: the Topic's latest succeeded Inspections' cost scaled to the
 * pick's size, or the kind's default from the pick's size. savePick saves a changed pick and returns false after showing a refusal.
 */
export function useInspectionWorkspaces({
	topicId,
	inspectionKind,
	isEnabled,
}: {
	topicId: string | undefined
	inspectionKind?: InspectionKind | UnknownCase | null
	isEnabled: boolean
}): InspectionWorkspaces {
	// the read for an editor, the paths the editor switched to, null until a switch, and the save's refusal line
	const modulesQuery = useQuery({
		queryKey: ["topic-repository-modules", topicId],
		queryFn: () => readInspectionRepositoryModules(topicId ?? ""),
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

	// the pick's estimate, for a kind this release knows and a read that brought the succeeded Inspections
	const measured = modulesQuery.data && "succeededInspectionCosts" in modulesQuery.data ? modulesQuery.data : undefined
	const estimateCents =
		pickTotal && measured?.succeededInspectionCosts && inspectionKind && inspectionKind !== "unknown"
			? toInspectionEstimateCents({
					inspectionKind,
					inspectionModel: measured.inspectionModel,
					defaultInspectionModel: measured.defaultInspectionModel ?? DEFAULT_INSPECTION_MODEL,
					succeededInspectionCosts: measured.succeededInspectionCosts,
					inspectableBytes:
						pickedPaths === null
							? measured.inspectableBytes
							: Math.min(INSPECTION_SIZE_LIMIT_BYTES, pickTotal.inspectableBytes),
				})
			: null

	// Permit an oversized selection once the read authorizes a save.
	const isPickBlocked = pickedPaths !== null && !modulesPicker.isSavable

	// save a changed pick, where an unchanged pick, and a Topic with no workspaces, save nothing
	const savePick = async (): Promise<boolean> => {
		setSendErrorLine(null)
		if (pickedPaths === null) {
			return true
		}

		// a refusal shows in place and stops the caller
		const saveResult = await sendInspectionRepositoryModulePaths(topicId ?? "", pickedPaths)
		if ("refusal" in saveResult) {
			setSendErrorLine(toModulesRefusalLine(saveResult.refusal))
			return false
		}
		return true
	}
	return {
		// the read and the pick
		modules: modulesPicker.modules,
		modulePaths,
		pickTotal,
		estimateCents,
		isPending: isEnabled && modulesQuery.isPending,
		errorLine,
		isPickBlocked,

		// the switch and the save
		togglePath: (path) => setPickedPaths(toToggledModulePaths(modulesPicker.modules, modulePaths, path)),
		savePick,
	}
}
