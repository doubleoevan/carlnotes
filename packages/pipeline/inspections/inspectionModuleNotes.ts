// the short note on each file that a read keeps for the next read: the role, the callers and the exported names
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

export type InspectionModuleNote = {
	path: string
	role: string
	digest: string
	callers: string[]
	outputs: string[]
	queries: number[]
	uncertain: string[]
	citations: number[]
}

/**
 * Returns a note on each file of the read. An unchanged file keeps its note of the last read.
 */
export function toInspectionModuleNotes(
	readPlan: InspectionReadPlan,
	inspectionArchitecture: InspectionArchitecture,
): InspectionModuleNote[] {
	const priorModuleNotesByPath = new Map(readPlan.prior?.notes.map((moduleNote) => [moduleNote.path, moduleNote]))
	const selectedPaths = new Set(readPlan.decision.paths)
	return readPlan.map.files.map((mapFile) => {
		const priorModuleNote = priorModuleNotesByPath.get(mapFile.path)
		// Rebuild the note of a file that feedback rejected, even if the file is unchanged.
		const shouldRebuildNote = readPlan.rejectedPaths?.has(mapFile.path)
		if (!shouldRebuildNote && priorModuleNote?.digest === mapFile.hash && !selectedPaths.has(mapFile.path)) {
			return priorModuleNote
		}
		const matchingComponent = inspectionArchitecture.components.find((architectureComponent) =>
			architectureComponent.filePaths.includes(mapFile.path),
		)
		const exportedSymbols = mapFile.symbols.filter((declaredSymbol) => declaredSymbol.exported)
		return {
			path: mapFile.path,
			digest: mapFile.hash,
			role: shouldRebuildNote ? "Review the current source" : (matchingComponent?.role ?? "Unclassified"),
			callers: mapFile.callers,
			queries: shouldRebuildNote ? [] : mapFile.queries,
			outputs: exportedSymbols.map((exportedSymbol) => exportedSymbol.name),
			uncertain: mapFile.unresolved,
			citations: [
				...new Set([
					1,
					...mapFile.routes,
					...mapFile.jobs,
					...mapFile.queries,
					...exportedSymbols.map((exportedSymbol) => exportedSymbol.line),
				]),
			],
		}
	})
}

/**
 * Returns up to 30 notes of the last read on unchanged files. Each file is selected, is imported by a selected file or
 * imports a selected file.
 */
export function listPriorModuleNotes(readPlan: InspectionReadPlan): string[] {
	if (readPlan.decision.mode !== "incremental" || !readPlan.prior) {
		return []
	}
	// Keep prior notes near the selected files.
	const mapFilesByPath = new Map(readPlan.map.files.map((mapFile) => [mapFile.path, mapFile]))
	const selectedPaths = new Set(readPlan.decision.paths)
	const adjacentPaths = new Set(
		readPlan.map.files
			.filter((mapFile) => selectedPaths.has(mapFile.path))
			.flatMap((mapFile) => [...mapFile.references, ...mapFile.callers]),
	)
	return readPlan.prior.notes
		.filter(
			(moduleNote) =>
				!readPlan.rejectedPaths?.has(moduleNote.path) &&
				mapFilesByPath.get(moduleNote.path)?.hash === moduleNote.digest &&
				(selectedPaths.has(moduleNote.path) || adjacentPaths.has(moduleNote.path)),
		)
		.slice(0, 30)
		.map(({ path: filePath, role, outputs: exportedSymbols, queries, citations }) =>
			JSON.stringify({
				path: filePath,
				role: role.slice(0, 400),
				outputs: exportedSymbols.slice(0, 10),
				queries: queries.slice(0, 8),
				citations: citations.slice(0, 8),
			}),
		)
}
