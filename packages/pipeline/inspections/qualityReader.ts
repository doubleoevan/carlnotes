import { reportErrorName } from "@carlnotes/server/monitoring"
import { readInspectionRulebook } from "./inspectionRulebook"
import { type InspectionFindingCandidate, SCRIPT_PATH_PATTERN } from "./inspectionStaticChecks"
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

// the Quality checks' result, with no child process for files that hold no JS, TS or package.json
async function readQualityCheckResult(files: Map<string, string>): Promise<ReturnType<typeof runQualityStaticChecks>> {
	// files the checks can't read have no candidates
	if (![...files.keys()].some((filePath) => SCRIPT_PATH_PATTERN.test(filePath) || filePath.endsWith("package.json"))) {
		return { inspectionFindingCandidates: [], hasCompleteDuplicatePairs: true }
	}

	// the checks in their child process
	return readStaticChecksInChildProcess({
		childScriptUrl: new URL("./qualityReaderChild.ts", import.meta.url),
		files,
		readerName: "Quality",
	})
}

// Price the same evidence that the incremental finder sees, including copies with no import edge.
export async function expandQualityReadPaths(
	files: Map<string, string>,
	paths: string[],
	remainingBytes: number,
): Promise<string[] | null> {
	// use the existing full-read estimate when the duplicate check cannot establish a narrower scope
	const checks = await readQualityCheckResult(files).catch((error) => {
		reportErrorName(error, "inspection", { read: "duplicatePairs" })
		return null
	})
	if (!checks?.hasCompleteDuplicatePairs) {
		return null
	}

	// expand the selection only with verified duplicate pairs
	const { inspectionFindingCandidates } = checks
	const included = new Set(paths)
	const neighbors = indexDuplicatePaths(inspectionFindingCandidates)
	// Set iteration also visits each newly added counterpart once.
	for (const path of included) {
		for (const related of neighbors.get(path) ?? []) {
			if (included.has(related)) {
				continue
			}
			// Direct callers and unchanged copies share the same extra source allowance.
			remainingBytes -= Buffer.byteLength(files.get(related) ?? "")
			if (remainingBytes < 0) {
				return null
			}
			included.add(related)
		}
	}

	// the rulebook files and the module manifests, then every path in order
	for (const { path } of readInspectionRulebook(files)) {
		included.add(path)
	}
	for (const path of REPOSITORY_MODULE_MANIFEST_PATHS.filter((manifest) => files.has(manifest))) {
		included.add(path)
	}
	return [...included].sort()
}

// Connect both ends so a change to either copy also reads its counterpart.
function indexDuplicatePaths(
	inspectionFindingCandidates: InspectionFindingCandidate<"quality">[],
): Map<string, Set<string>> {
	// each matching token sequence's two files, linked both ways
	const neighbors = new Map<string, Set<string>>()
	for (const inspectionFindingCandidate of inspectionFindingCandidates) {
		// a candidate that names no matching file links nothing
		if (
			inspectionFindingCandidate.checkName !== "matchingTokenSequence" ||
			!inspectionFindingCandidate.matchingFilePath
		) {
			continue
		}

		// link the two files each way
		const matchingFilePath = inspectionFindingCandidate.matchingFilePath
		for (const [from, to] of [
			[matchingFilePath, inspectionFindingCandidate.path],
			[inspectionFindingCandidate.path, matchingFilePath],
		] as const) {
			const related = neighbors.get(from) ?? new Set<string>()
			related.add(to)
			neighbors.set(from, related)
		}
	}
	return neighbors
}
