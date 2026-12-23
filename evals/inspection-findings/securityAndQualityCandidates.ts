// the static candidates of Security and Quality on a language fixture. no paid suite grades the two kinds there
import { readQualityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/qualityReader"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { readSecurityInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/securityReader"
import { loadNamedFixture } from "./inspectionFixtures"

// the static checks of the two kinds, each run in its child process as an Inspection runs them
const CANDIDATE_READERS = {
	security: readSecurityInspectionFindingCandidates,
	quality: readQualityInspectionFindingCandidates,
}

// the check reads the fixture's folder, its name in an error, each kind's expected candidates as the path, the line and
// the check in sorted order, and the files to change first
export type CheckSecurityAndQualityCandidatesOptions = {
	fixtureName: string
	shortFixtureName: string
	expectedCandidateTexts: Record<keyof typeof CANDIDATE_READERS, string[]>
	changedFiles?: Map<string, string>
}

/**
 * Checks that a fixture's Security and Quality candidates are the expected ones and no other, with no model call.
 */
export async function checkSecurityAndQualityCandidates({
	fixtureName,
	shortFixtureName,
	expectedCandidateTexts,
	changedFiles = new Map(),
}: CheckSecurityAndQualityCandidatesOptions): Promise<void> {
	for (const inspectionKind of ["security", "quality"] as const) {
		// read the kind's own selection. each of the two kinds keeps the test code that Performance drops
		const inspectionKindFixture = await loadNamedFixture(fixtureName, inspectionKind)
		const snapshotFiles = replaceFiles(inspectionKindFixture.snapshotFiles, changedFiles)
		const sourceRead = await readSnapshotSource({ snapshotFiles, inspectionKind })

		// write each line that has a candidate once. a path and the read of that path can share a line
		const staticCandidates = await CANDIDATE_READERS[inspectionKind](snapshotFiles, sourceRead)
		const staticCandidateTexts = [
			...new Set(staticCandidates.map(({ path, line, checkName }) => `${path}:${line} ${checkName}`)),
		].sort()

		// require the planted candidates and no other
		if (staticCandidateTexts.join("\n") !== expectedCandidateTexts[inspectionKind].join("\n")) {
			throw new Error(`Unexpected ${shortFixtureName} ${inspectionKind} candidates: ${staticCandidateTexts.join(", ")}`)
		}
	}
}

/**
 * Returns the files with each changed file in place of the file of the same path.
 */
export function replaceFiles(
	snapshotFiles: Map<string, string>,
	changedFiles: Map<string, string>,
): Map<string, string> {
	return new Map([...snapshotFiles].map(([path, fileText]) => [path, changedFiles.get(path) ?? fileText]))
}
