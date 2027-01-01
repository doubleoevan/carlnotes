// the replies to the checks after a read: the recheck of each finding and the second check that writes its guidance
import type { StoredCheckpointOptions } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { FileRequest } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { loadStoredCheckpoint, toMessageResponse, withStoredRevision } from "./parallelFileReadTestFixtures"

// the guidance that a second check writes
export const FIX_GUIDANCE = "Load one page at a time."

/**
 * Confirms every finding in both of its checks, and leaves each other request to its own reply.
 */
export function toCheckReply(request: FileRequest): Response | undefined {
	switch (toRequestName(request)) {
		case "recheck":
			return toMessageResponse(JSON.stringify({ mechanismStatus: "present", severity: "high", isOnHotPath: true }))
		case "second check":
			return toGuidanceReply(FIX_GUIDANCE)
	}
}

/**
 * Confirms a finding in its second check with this guidance text, which may be empty.
 */
export function toGuidanceReply(guidanceText: string): Response {
	return toMessageResponse(JSON.stringify({ confirmed: true, guidance: guidanceText }))
}

/**
 * Tells the checks and the architecture read from the requests about files.
 */
export function toRequestName({ kind, body }: FileRequest): string {
	if (kind !== "other") {
		return kind
	}

	// each check names the fields of its answer
	const requestText = JSON.stringify(body)
	if (requestText.includes("mechanismStatus")) {
		return "recheck"
	}
	return requestText.includes("confirmed") ? "second check" : "architecture"
}

/**
 * Counts the reported findings whose second check was answered, with guidance or without.
 */
export async function countCheckedFindings(options: StoredCheckpointOptions): Promise<number> {
	const { pass, unverifiedFingerprints } = await loadStoredCheckpoint(await withStoredRevision(options))
	return pass.findings.filter((finding) => finding.fixGuidance).length + (unverifiedFingerprints?.length ?? 0)
}
