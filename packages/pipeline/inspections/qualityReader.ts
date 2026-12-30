import { createMemoryCollection } from "@carlnotes/server/memoryCollection"
import { reportErrorName } from "@carlnotes/server/monitoring"
import type { IncrementalCloneRequest } from "./incrementalClonePaths"
import { readInspectionRulebook } from "./inspectionRulebook"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionFindingCandidate, validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import {
	type QualityStaticChecksRequest,
	type runQualityStaticChecks,
	toQualityStaticChecksInput,
} from "./qualityStaticChecks"
import { REPOSITORY_MODULE_MANIFEST_PATHS } from "./repositoryModules"
import { countCandidates } from "./staticCheckCounts"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

type QualityCheckResult = Awaited<ReturnType<typeof runQualityStaticChecks>>

/**
 * Runs the Quality static checks on the snapshot's files in their child process and returns the candidates.
 */
export async function readQualityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
	sourceRead: InspectionSourceRead,
	allLeads = false,
): Promise<InspectionFindingCandidate<"quality">[]> {
	const staticChecksStartedAtMs = performance.now()
	const inspectionFindingCandidates = (await readQualityCheckResult(snapshotFiles, sourceRead, allLeads))
		.inspectionFindingCandidates
	countCandidates(inspectionFindingCandidates.length, staticChecksStartedAtMs)
	return inspectionFindingCandidates
}

// Run the language-independent checks whenever the selection contains data.
async function readQualityCheckResult(
	files: Map<string, string>,
	sourceRead: InspectionSourceRead,
	allLeads: boolean,
): Promise<QualityCheckResult> {
	// files the checks can't read have no candidates
	if (!files.size) {
		return { inspectionFindingCandidates: [], hasCompleteDuplicatePairs: true }
	}

	// build the request and collect what the build let go of. a large tree leaves hundreds of megabytes
	const collectMemory = createMemoryCollection()
	const staticChecksInput = toQualityStaticChecksInput(files, sourceRead)
	compactSymbols(staticChecksInput.request)
	collectMemory()

	// the checks in their child process
	const qualityCheckResult = await readStaticChecksInChildProcess<QualityCheckResult, QualityStaticChecksRequest>({
		childScriptUrl: new URL("./qualityReaderChild.ts", import.meta.url),
		...staticChecksInput,
		request: { ...staticChecksInput.request, allLeads },
		readerName: "Quality",
	})
	validateInspectionFindingCandidates(files, qualityCheckResult.inspectionFindingCandidates, allLeads)
	return qualityCheckResult
}

// Price the same evidence that the incremental finder sees, including copies with no import edge.
export async function expandQualityReadPaths(
	files: Map<string, string>,
	paths: string[],
	remainingBytes: number,
): Promise<string[] | null> {
	// Bound the changed-file index separately from the full selection's optional leads.
	const expanded = await readStaticChecksInChildProcess<string[] | null, IncrementalCloneRequest>({
		childScriptUrl: new URL("./incrementalCloneReaderChild.ts", import.meta.url),
		request: { paths, remainingBytes },
		files,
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

// Send one copy of each distinct list of declarations, preserving file order and all path-dependent edges.
function compactSymbols(request: QualityStaticChecksRequest) {
	const firstBySymbols = new Map<string, number>()
	const duplicates: [number, number][] = []
	for (const [index, file] of request.sourceRead.map.files.entries()) {
		if (!file.symbols.length) {
			continue
		}
		const original = firstBySymbols.getOrInsert(JSON.stringify(file.symbols), index)
		// Replace only the checked file's own reference. Its immutable source map stays intact.
		if (original !== index) {
			file.symbols = []
			duplicates.push([index, original])
		}
	}
	request.symbolCopies = duplicates
}
