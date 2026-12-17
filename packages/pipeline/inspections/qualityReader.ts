import { reportErrorName } from "@carlnotes/server/monitoring"
import { readInspectionRulebook } from "./inspectionRulebook"
import { type InspectionFindingCandidate, validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import type { runQualityStaticChecks } from "./qualityStaticChecks"
import { REPOSITORY_MODULE_MANIFEST_PATHS } from "./repositoryModules"
import { countCandidates } from "./staticCheckCounts"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

/** Analyzes pinned strings in a dedicated reader on both cached and fresh snapshots. */
export async function readQualityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
): Promise<InspectionFindingCandidate<"quality">[]> {
	const staticChecksStartedAtMs = performance.now()
	const inspectionFindingCandidates = (await readQualityCheckResult(snapshotFiles)).inspectionFindingCandidates
	countCandidates(inspectionFindingCandidates.length, staticChecksStartedAtMs)
	return inspectionFindingCandidates
}

// Run the language-independent checks whenever the selection contains data.
async function readQualityCheckResult(files: Map<string, string>): Promise<ReturnType<typeof runQualityStaticChecks>> {
	// files the checks can't read have no candidates
	if (!files.size) {
		return { inspectionFindingCandidates: [], hasCompleteDuplicatePairs: true }
	}

	// the checks in their child process
	const qualityCheckResult = await readStaticChecksInChildProcess<ReturnType<typeof runQualityStaticChecks>>({
		childScriptUrl: new URL("./qualityReaderChild.ts", import.meta.url),
		files,
		readerName: "Quality",
	})
	validateInspectionFindingCandidates(files, qualityCheckResult.inspectionFindingCandidates)
	return qualityCheckResult
}

// Price the same evidence that the incremental finder sees, including copies with no import edge.
export async function expandQualityReadPaths(
	files: Map<string, string>,
	paths: string[],
	remainingBytes: number,
): Promise<string[] | null> {
	// Bound the changed-file index separately from the full selection's optional leads.
	const expanded = await readStaticChecksInChildProcess<
		string[] | null,
		{ files: Map<string, string>; paths: string[]; remainingBytes: number }
	>({
		childScriptUrl: new URL("./incrementalCloneReaderChild.ts", import.meta.url),
		files: { files, paths, remainingBytes },
		readerName: "Quality",
	}).catch((error) => {
		reportErrorName(error, "inspection", { read: "duplicatePairs" })
		return null
	})
	if (!expanded) {
		return null
	}
	const included = new Set(expanded)

	// the rulebook files and the module manifests, then every path in order
	for (const { path } of readInspectionRulebook(files)) {
		included.add(path)
	}
	for (const path of REPOSITORY_MODULE_MANIFEST_PATHS.filter((manifest) => files.has(manifest))) {
		included.add(path)
	}
	return [...included].sort()
}
