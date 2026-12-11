// the new inspection dialog's module picker: the modules it lists, a module picked or unpicked, and the picked size
// measured against the inspection size limit
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	type RepositoryModule,
	toInspectionSizeText,
} from "@carlnotes/contracts/inspections"
import type { NewInspectionState } from "./newInspection"

/**
 * Returns the module paths with the path picked or unpicked, in the modules' order.
 */
export function toToggledModulePaths(
	repositoryModules: RepositoryModule[],
	modulePaths: string[],
	toggledModulePath: string,
): string[] {
	// unpick a picked path, or pick it
	const pickedPaths = new Set(modulePaths)
	if (pickedPaths.has(toggledModulePath)) {
		pickedPaths.delete(toggledModulePath)
	} else {
		pickedPaths.add(toggledModulePath)
	}

	// keep the modules' order
	return repositoryModules
		.map((repositoryModule) => repositoryModule.path)
		.filter((modulePath) => pickedPaths.has(modulePath))
}

/**
 * Returns the measured size of a pick against the limit, as "12.4 MB of 50.0 MB", and whether it is over: the picked
 * modules' sum, or the whole repository's measured size if none is picked. A pick of none whose whole size is not
 * known has no total, and its save measures it.
 */
export function toModulePickTotal({
	modules: repositoryModules,
	modulePaths,
	wholeRepositoryBytes,
}: {
	modules: RepositoryModule[]
	modulePaths: string[]
	wholeRepositoryBytes: number | null
}): { totalText: string; isOverLimit: boolean; inspectableBytes: number } | null {
	// the picked modules' bytes, or the whole repository's
	const pickedPaths = new Set(modulePaths)
	const pickedBytes = modulePaths.length
		? repositoryModules.reduce(
				(pickedModuleBytes, repositoryModule) =>
					pickedModuleBytes + (pickedPaths.has(repositoryModule.path) ? repositoryModule.inspectableBytes : 0),
				0,
			)
		: wholeRepositoryBytes

	// a pick of none whose whole size is not known has no total
	if (pickedBytes === null) {
		return null
	}
	return {
		totalText: toInspectionSizeText(pickedBytes),
		isOverLimit: pickedBytes > INSPECTION_SIZE_LIMIT_BYTES,
		inspectableBytes: pickedBytes,
	}
}

/**
 * Returns the state with a module picked or unpicked, which the dialog previews again.
 */
export function withToggledModule(
	newInspectionState: NewInspectionState,
	toggledModulePath: string,
): NewInspectionState {
	return {
		...newInspectionState,
		modulePaths: toToggledModulePaths(
			toPickerModules(newInspectionState),
			newInspectionState.modulePaths,
			toggledModulePath,
		),
	}
}

/**
 * Returns the modules the picker lists: the preview's, or the ones a refusal for the size limit came with.
 */
export function toPickerModules({
	inspectionPreview,
	refusal: inspectionCreateRefusal,
}: NewInspectionState): RepositoryModule[] {
	return inspectionCreateRefusal?.modules ?? inspectionPreview?.modules ?? []
}

/**
 * Returns the measured size of what is picked against the limit, as "12.4 MB of 50.0 MB", and whether it is over: the
 * picked modules' sum, or the whole repository's measured size if none is picked.
 */
export function toPickerTotal(
	newInspectionState: NewInspectionState,
): NonNullable<ReturnType<typeof toModulePickTotal>> {
	const wholeRepositoryBytes =
		newInspectionState.refusal?.inspectableBytes ?? newInspectionState.inspectionPreview?.inspectableBytes ?? 0
	const pickTotal = toModulePickTotal({
		modules: toPickerModules(newInspectionState),
		modulePaths: newInspectionState.modulePaths,
		wholeRepositoryBytes,
	})
	return (
		pickTotal ?? {
			totalText: toInspectionSizeText(wholeRepositoryBytes),
			isOverLimit: false,
			inspectableBytes: wholeRepositoryBytes,
		}
	)
}
