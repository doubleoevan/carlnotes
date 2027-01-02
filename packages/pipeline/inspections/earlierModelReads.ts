// the files that an incremental read leaves alone after a change of the model, and the verdicts on these files
import type { InspectionPriorRead, InspectionReadEvidence } from "./inspectionReadHistory"
import { toMapFileHashes } from "./inspectionRepositoryMap"

type EarlierModelByPathOptions = {
	priorRead?: Pick<InspectionPriorRead, "alias" | "pathsByEarlierModel">
	aiModelAlias: string
	filePaths: Iterable<string>
	selectedPaths: Iterable<string>
}

/**
 * Returns the files that an incremental read leaves alone, each with the alias of the earlier model that read the file
 * last. The current model reads such a file again once a change selects it.
 */
export function toEarlierModelByPath({
	priorRead,
	aiModelAlias,
	filePaths,
	selectedPaths,
}: EarlierModelByPathOptions): Map<string, string> {
	// start from the files that the last read left to an earlier model
	const lastModelByPath = new Map<string, string>()
	for (const [earlierAiModelAlias, earlierFilePaths] of Object.entries(priorRead?.pathsByEarlierModel ?? {})) {
		for (const filePath of earlierFilePaths) {
			lastModelByPath.set(filePath, earlierAiModelAlias)
		}
	}

	// keep every unselected file whose last model is not the current model
	const selectedFilePaths = new Set(selectedPaths)
	const earlierModelByPath = new Map<string, string>()

	// take the last read's own model for a file that no earlier model's list names
	for (const filePath of filePaths) {
		const lastAiModelAlias = lastModelByPath.get(filePath) ?? priorRead?.alias
		if (lastAiModelAlias && lastAiModelAlias !== aiModelAlias && !selectedFilePaths.has(filePath)) {
			earlierModelByPath.set(filePath, lastAiModelAlias)
		}
	}
	return earlierModelByPath
}

/**
 * Returns the file paths grouped by the model that read each file last, as the evidence stores them. Returns
 * undefined without such a file.
 */
export function toPathsByEarlierModel(earlierModelByPath: Map<string, string>): Record<string, string[]> | undefined {
	if (!earlierModelByPath.size) {
		return
	}
	const pathEntriesByEarlierModel = Map.groupBy(earlierModelByPath, ([, earlierAiModelAlias]) => earlierAiModelAlias)
	return Object.fromEntries(
		[...pathEntriesByEarlierModel].map(([earlierAiModelAlias, pathEntries]) => [
			earlierAiModelAlias,
			pathEntries.map(([filePath]) => filePath),
		]),
	)
}

type StoredLeadDecisionsOptions = Pick<InspectionReadEvidence, "leadDecisions" | "map"> & {
	priorRead?: InspectionPriorRead
	earlierModelByPath: Map<string, string>
}

/**
 * Returns this read's lead verdicts with the last read's verdicts on the files that this read left alone. A verdict
 * that consulted a changed file is left out.
 */
export function toStoredLeadDecisions({
	leadDecisions,
	map,
	priorRead,
	earlierModelByPath,
}: StoredLeadDecisionsOptions): InspectionReadEvidence["leadDecisions"] {
	// keep each earlier verdict that consulted a left-alone file and no changed file
	const currentFileHashes = toMapFileHashes(map)
	const earlierLeadDecisions = Object.entries(priorRead?.leadDecisions ?? {}).filter(([, { evidence }]) => {
		const consultedFileHashes = Object.entries(evidence.hashes)
		return (
			consultedFileHashes.some(([filePath]) => earlierModelByPath.has(filePath)) &&
			consultedFileHashes.every(([filePath, fileHash]) => currentFileHashes.get(filePath) === fileHash)
		)
	})

	// a verdict of this read replaces an earlier verdict on the same lead
	return earlierLeadDecisions.length ? { ...Object.fromEntries(earlierLeadDecisions), ...leadDecisions } : leadDecisions
}
