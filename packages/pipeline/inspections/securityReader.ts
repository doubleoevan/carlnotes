import type { InspectionSourceRead } from "./inspectionSourceRead"
import { type InspectionFindingCandidate, validateInspectionFindingCandidates } from "./inspectionStaticChecks"
import type { SecurityStaticChecksRequest } from "./securityStaticChecks"
import { countCandidates } from "./staticCheckCounts"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

/**
 * Returns the Security candidates of the pinned files, read in a dedicated child process with no checkout, no project
 * configuration and no repository code run.
 */
export async function readSecurityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
	{ candidates: sourceCandidates }: Pick<InspectionSourceRead, "candidates">,
): Promise<InspectionFindingCandidate<"security">[]> {
	const staticChecksStartedAtMs = performance.now()
	const inspectionFindingCandidates = await readStaticChecksInChildProcess<
		InspectionFindingCandidate<"security">[],
		SecurityStaticChecksRequest
	>({
		childScriptUrl: new URL("./securityReaderChild.ts", import.meta.url),
		request: { sourceCandidates },
		files: snapshotFiles,
		readerName: "Security",
	})
	validateInspectionFindingCandidates(snapshotFiles, inspectionFindingCandidates)
	countCandidates(inspectionFindingCandidates.length, staticChecksStartedAtMs)
	return inspectionFindingCandidates
}
