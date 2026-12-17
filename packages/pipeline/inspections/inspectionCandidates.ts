import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { InspectionFindingPass } from "./inspectionFindingPrompts"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { type InspectionFindingCandidate, runPerformanceStaticChecks } from "./inspectionStaticChecks"

// Group static evidence by subject for both the signed estimate and the actual read.
export async function collectInspectionFindingCandidates(
	{ readInspectionFindingCandidates }: InspectionFindingPass,
	snapshotFiles: Map<string, string>,
	repositoryMap?: InspectionRepositoryMap,
	dependencyFiles?: Map<string, string>,
): Promise<ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]> | undefined> {
	if (!readInspectionFindingCandidates) {
		return repositoryMap ? runPerformanceStaticChecks(snapshotFiles, repositoryMap) : undefined
	}
	const inspectionFindingCandidates = await readInspectionFindingCandidates(snapshotFiles)
	if (!dependencyFiles) {
		return Map.groupBy(inspectionFindingCandidates, (inspectionFindingCandidate) => inspectionFindingCandidate.subject)
	}
	// Require a repository-wide scan before calling a changed dependency unused.
	const repositoryCandidates = await readInspectionFindingCandidates(dependencyFiles)
	const dependencyCandidates = repositoryCandidates.flatMap((inspectionFindingCandidate) => {
		if (
			inspectionFindingCandidate.checkName !== "declaredDependency" ||
			!snapshotFiles.has(inspectionFindingCandidate.path)
		) {
			return []
		}
		// Keep the matching span as context for the selected file.
		return [
			{
				...inspectionFindingCandidate,
				checkObservation: JSON.stringify({
					dependency: inspectionFindingCandidate.checkObservation,
					selectedFilesScanned: dependencyFiles.size,
					staticImports: 0,
					packageCallSites: 0,
				}),
			},
		]
	})
	// Restrict candidate paths to the current selection.
	return Map.groupBy(
		[
			...dependencyCandidates,
			...inspectionFindingCandidates.filter(
				(inspectionFindingCandidate) => inspectionFindingCandidate.checkName !== "declaredDependency",
			),
		],
		(inspectionFindingCandidate) => inspectionFindingCandidate.subject,
	)
}
