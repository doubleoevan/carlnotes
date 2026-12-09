import { tmpdir } from "node:os"
import { runChildProcessRequest, toChildProcessEnvironment } from "@carlnotes/server/childProcessRequest"
import { readInspectionRulebook } from "./inspectionRulebook"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import type { runQualityStaticChecks } from "./qualityStaticChecks"
import { REPOSITORY_MODULE_MANIFEST_PATHS } from "./repositoryModules"

/** Analyzes pinned strings in a dedicated reader on both cached and fresh snapshots. */
export async function readQualityInspectionFindingCandidates(
	files: Map<string, string>,
): Promise<InspectionFindingCandidate<"quality">[]> {
	return (await readQualityCheckResult(files)).inspectionFindingCandidates
}

async function readQualityCheckResult(files: Map<string, string>): Promise<ReturnType<typeof runQualityStaticChecks>> {
	if (![...files.keys()].some((path) => /\.[cm]?[jt]sx?$/i.test(path) || path.endsWith("package.json"))) {
		return { inspectionFindingCandidates: [], hasCompleteDuplicatePairs: true }
	}
	return runChildProcessRequest({
		scriptPath: Bun.fileURLToPath(new URL("./qualityReaderChild.ts", import.meta.url)),
		request: files,
		env: toChildProcessEnvironment(tmpdir(), []),
		timeLimitMs: 90000,
		killSignal: "SIGKILL",
		toResult: (reply: ReturnType<typeof runQualityStaticChecks>) => reply,
		toTimeLimitError: () => new Error("Quality reader timed out"),
		toExitError: () => new Error("Quality reader stopped"),
	})
}

// Price the same evidence that the incremental finder sees, including copies with no import edge.
export async function expandQualityReadPaths(
	files: Map<string, string>,
	paths: string[],
	remainingBytes: number,
): Promise<string[] | null> {
	const { inspectionFindingCandidates, hasCompleteDuplicatePairs } = await readQualityCheckResult(files)
	if (!hasCompleteDuplicatePairs) {
		return null
	}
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
	const neighbors = new Map<string, Set<string>>()
	for (const inspectionFindingCandidate of inspectionFindingCandidates) {
		if (
			inspectionFindingCandidate.checkName !== "matchingTokenSequence" ||
			!inspectionFindingCandidate.matchingFilePath
		) {
			continue
		}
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
