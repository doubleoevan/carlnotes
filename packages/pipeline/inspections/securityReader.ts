import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { countCandidates } from "./staticCheckCounts"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

/**
 * Returns the Security candidates of the pinned files, read in a dedicated child process with no checkout, no project
 * configuration and no repository code run.
 */
export async function readSecurityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
): Promise<InspectionFindingCandidate<"security">[]> {
	const staticChecksStartedAtMs = performance.now()
	const inspectionFindingCandidates = await readStaticChecksInChildProcess<InspectionFindingCandidate<"security">[]>({
		childScriptUrl: new URL("./securityReaderChild.ts", import.meta.url),
		files: snapshotFiles,
		readerName: "Security",
	})
	countCandidates(inspectionFindingCandidates.length, staticChecksStartedAtMs)
	return inspectionFindingCandidates
}
