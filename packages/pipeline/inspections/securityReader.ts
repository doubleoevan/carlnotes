import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

/**
 * Returns the Security candidates of the pinned files, read in a dedicated child process with no checkout, no project
 * configuration and no repository code run.
 */
export function readSecurityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
): Promise<InspectionFindingCandidate<"security">[]> {
	return readStaticChecksInChildProcess({
		childScriptUrl: new URL("./securityReaderChild.ts", import.meta.url),
		files: snapshotFiles,
		readerName: "Security",
	})
}
