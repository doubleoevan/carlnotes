// the subjects that a report card can grade, found over the whole selection while the pass holds its source read

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTION_KINDS, type InspectionSubject, performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { inspectionSubjectPaths } from "./inspectionScopes"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { collectPerformanceCandidates } from "./performanceCandidates"

/**
 * Describes the Performance subjects that have a candidate and the subjects that have no file to read.
 */
export type InspectionApplicableSubjects = {
	subjectsWithInspectionFindingCandidates: InspectionSubject[]
	emptySubjects: InspectionSubject[]
}

/**
 * Returns the subjects that a report card can grade, from a source read of the whole selection.
 */
export function toInspectionApplicableSubjects({
	inspectionKind,
	snapshotFiles,
	sourceRead,
}: {
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	sourceRead: Pick<InspectionSourceRead, "map" | "candidates" | "readerFailure">
}): InspectionApplicableSubjects {
	// only the Performance control subjects depend on a candidate. a read without a map cannot rule one out
	const isDegradedRead = Boolean(sourceRead.readerFailure)
	const subjectsWithInspectionFindingCandidates =
		inspectionKind !== "performance"
			? []
			: isDegradedRead
				? [...performanceControlSubjects]
				: [...collectPerformanceCandidates({ sourceCandidates: sourceRead.candidates }).keys()]

	// a subject with no candidate and no file to read is empty. a read without a map finds each subject's files by path
	const repositoryMap = isDegradedRead ? undefined : sourceRead.map
	const emptySubjects = INSPECTION_KINDS[inspectionKind].subjects.filter(
		(inspectionSubject) =>
			!sourceRead.candidates.some((candidate) => candidate.subject === inspectionSubject) &&
			!inspectionSubjectPaths({ subject: inspectionSubject, files: snapshotFiles, map: repositoryMap }).size,
	)
	return { subjectsWithInspectionFindingCandidates, emptySubjects }
}
