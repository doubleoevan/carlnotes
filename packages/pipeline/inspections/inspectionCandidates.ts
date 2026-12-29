import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { InspectionFindingPass } from "./inspectionFindingPrompts"
import { performanceOperations, queueControls } from "./inspectionMapOperations"
import { type InspectionSourceRead, limitSourceRead } from "./inspectionSourceRead"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { collectPerformanceCandidates } from "./performanceCandidates"

type CollectInspectionFindingCandidatesOptions = {
	findingPass: InspectionFindingPass
	// the files that the pass may see and the source read of the whole snapshot that the files come from
	snapshotFiles: Map<string, string>
	sourceRead: InspectionSourceRead
	// the whole snapshot, if the pass sees a part of it that holds a package manifest
	dependencyFiles?: Map<string, string>
}

// Group static evidence by subject for both the signed estimate and the actual read.
export async function collectInspectionFindingCandidates({
	findingPass: { readInspectionFindingCandidates },
	snapshotFiles,
	sourceRead,
	dependencyFiles,
}: CollectInspectionFindingCandidatesOptions): Promise<
	ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>
> {
	// keep the matches that the visible files show
	const visibleRead = limitSourceRead(sourceRead, snapshotFiles)
	if (!readInspectionFindingCandidates) {
		const staticChecksStartedAtMs = performance.now()
		const sourceCandidates = performanceOperations(visibleRead, snapshotFiles)
		const queueControlSites = sourceCandidates.some((sourceCandidate) => sourceCandidate.checkName === "workerQueue")
			? queueControls(visibleRead, snapshotFiles)
			: []
		const inspectionFindingCandidatesBySubject = collectPerformanceCandidates({
			sourceCandidates,
			repositoryMap: visibleRead.map,
			staticChecksStartedAtMs,
		})
		// give the subject one index of queue controls, separate from dispatch observations
		const workerInspectionFindingCandidate = inspectionFindingCandidatesBySubject
			.get("capacityAndDeploys")
			?.find((inspectionFindingCandidate) => inspectionFindingCandidate.checkName === "workerQueue")
		if (workerInspectionFindingCandidate && queueControlSites.length) {
			workerInspectionFindingCandidate.controlSites = queueControlSites
		}
		return inspectionFindingCandidatesBySubject
	}
	// read only the static checks for the selected kind
	const inspectionFindingCandidates = await readInspectionFindingCandidates(snapshotFiles, visibleRead)
	if (!dependencyFiles) {
		return Map.groupBy(inspectionFindingCandidates, (inspectionFindingCandidate) => inspectionFindingCandidate.subject)
	}
	// Require a repository-wide scan before calling a changed dependency unused.
	const repositoryCandidates = await readInspectionFindingCandidates(dependencyFiles, sourceRead)
	// Never describe an incomplete read as evidence of zero uses.
	const incompletePackages = new Set(sourceRead.incompletePackages.map((row) => row.packageName))
	const dependencyCandidates = repositoryCandidates.flatMap((inspectionFindingCandidate) => {
		// Require a visible declaration and complete source evidence for this package.
		if (
			inspectionFindingCandidate.checkName !== "declaredDependency" ||
			!snapshotFiles.has(inspectionFindingCandidate.path) ||
			sourceRead.unreadPaths.length > 0 ||
			incompletePackages.has(inspectionFindingCandidate.checkObservation)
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
					hasDynamicLoader: inspectionFindingCandidate.hasDynamicLoader ?? false,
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
