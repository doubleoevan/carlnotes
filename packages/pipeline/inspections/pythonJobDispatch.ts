// Trace queue dispatch from selected Python handlers to their producers and shared controls.
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"

/** Finds paths used only to register a different job. */
export function findHandlerPathsToSkip(
	file: InspectionRepositoryMapFile | undefined,
	previousHash: string | undefined,
	selected: ReadonlySet<string>,
): Set<string> | undefined {
	if (!file?.jobHandlers || previousHash !== file.hash) {
		return
	}
	// Keep all controls if no selected handler proves which dispatch key to follow.
	const selectedKeys = new Set(
		file.jobHandlers.filter((handler) => selected.has(handler.path)).map((handler) => handler.key),
	)
	if (selectedKeys.size) {
		return new Set(
			file.jobHandlers
				.filter((handler) => handler.exclusive && !selectedKeys.has(handler.key))
				.map((handler) => handler.path),
		)
	}
}

// Follow literal registrations to their producers and adapters without retaining repository text.
export function securityJobPaths(repositoryMap: InspectionRepositoryMap, selected: ReadonlySet<string>): Set<string> {
	const requiredPaths = new Set<string>()
	const jobKeys = new Set<string>()
	for (const file of repositoryMap.files) {
		// Resolve imported names by module path, including grouped and aliased imports.
		for (const handler of file.jobHandlers ?? []) {
			if (selected.has(handler.path)) {
				requiredPaths.add(file.path)
				jobKeys.add(handler.key)
			}
		}
	}
	// Include the producer and its direct database or queue adapter.
	for (const file of repositoryMap.files) {
		if (file.submittedJobs?.some((key) => jobKeys.has(key))) {
			requiredPaths.add(file.path)
			// Keep adapters in the producer's context.
			for (const path of file.references) {
				requiredPaths.add(path)
			}
		}
	}
	return requiredPaths
}
