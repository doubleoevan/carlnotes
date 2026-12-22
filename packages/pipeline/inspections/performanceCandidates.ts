// the Performance candidates of a read. each candidate is a line that the source reader's rules found.
// the candidate names the route file that reaches the line, or the line's own file
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { countCandidates } from "./staticCheckCounts"

// the most candidates that one subject's prompt holds
export const MAX_PERFORMANCE_SUBJECT_CANDIDATES = 100

/**
 * Matches a JavaScript or TypeScript worker registration with dispatch evidence.
 */
export function isWorkerDispatch(
	candidate: SourceReaderCandidate,
): candidate is SourceReaderCandidate & { checkObservation: string } {
	return (
		candidate.checkName === "workerQueue" &&
		candidate.subject === "capacityAndDeploys" &&
		!!candidate.checkObservation &&
		/\.[cm]?[jt]sx?$/.test(candidate.path)
	)
}

// the checks of a database call. a blocking call on the same line replaces these checks
const DATABASE_CHECK_NAMES = new Set(["loopQuery", "unboundedRead"])

type CollectPerformanceCandidatesOptions = {
	sourceCandidates: readonly SourceReaderCandidate[]
	// the map whose routes reach the candidates. no blocking call is on a request path without the map
	repositoryMap?: InspectionRepositoryMap
	// the paths of each subject's candidates. every path is added even past the limit of a prompt
	candidatePathsBySubject?: ReadonlyMap<InspectionSubject, Set<string>>
}

/**
 * Returns the Performance candidates by subject, at most a hundred each.
 */
export function collectPerformanceCandidates({
	sourceCandidates,
	repositoryMap,
	candidatePathsBySubject,
}: CollectPerformanceCandidatesOptions): Map<InspectionSubject, InspectionFindingCandidate<"performance">[]> {
	// keep the blocking calls on a request path and the other candidates that no blocking call replaces
	const staticChecksStartedAtMs = performance.now()
	const requestRoots = repositoryMap ? toRequestRoots(repositoryMap) : new Map<string, string>()
	const keptCandidates = keepRequestCandidates(sourceCandidates, requestRoots)

	// list each subject's candidates up to the limit of its prompt
	const candidatesBySubject = new Map<InspectionSubject, InspectionFindingCandidate<"performance">[]>()
	let candidateCount = 0
	for (const { subject, path, line, checkName, checkObservation } of keptCandidates) {
		// record every candidate's path for incremental planning, even past the limit of the subject's prompt
		candidatePathsBySubject?.get(subject)?.add(path)
		const subjectCandidates = candidatesBySubject.getOrInsertComputed(subject, () => [])
		if (subjectCandidates.length === MAX_PERFORMANCE_SUBJECT_CANDIDATES) {
			continue
		}

		// name the route file that the candidate is reached from, or the candidate's own file
		candidateCount += 1
		subjectCandidates.push({
			subject,
			path,
			line,
			checkName: checkName as InspectionFindingCandidate<"performance">["checkName"],
			entry: requestRoots.get(path) ?? path,
			...(checkName === "workerQueue" && checkObservation ? { checkObservation } : {}),
		})
	}
	countCandidates(candidateCount, staticChecksStartedAtMs)
	return candidatesBySubject
}

// a blocking call counts on a request path alone, where it replaces a database check on its line
function keepRequestCandidates(
	sourceCandidates: readonly SourceReaderCandidate[],
	requestRoots: Map<string, string>,
): SourceReaderCandidate[] {
	// the lines with a blocking call that a request reaches
	const blockingLines = new Set(
		sourceCandidates
			.filter(({ checkName, path }) => checkName === "blockingRequest" && requestRoots.has(path))
			.map(({ path, line }) => `${path}:${line}`),
	)

	// every other check stands by itself
	return sourceCandidates.filter(({ subject, checkName, path, line }) => {
		const isOnBlockingLine = blockingLines.has(`${path}:${line}`)
		return checkName === "blockingRequest"
			? isOnBlockingLine
			: subject !== "databaseQueries" || !isOnBlockingLine || !DATABASE_CHECK_NAMES.has(checkName)
	})
}

// each file that a request reaches and the route file that the file is reached from. only the map is read
function toRequestRoots(repositoryMap: InspectionRepositoryMap): Map<string, string> {
	// start from the files with a route. each route file is its own root
	const requestRoots = new Map<string, string>()
	const filesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	for (const mapFile of repositoryMap.files) {
		if (mapFile.routes.length) {
			requestRoots.set(mapFile.path, mapFile.path)
		}
	}

	// a file that a reached file references is reached from the same root
	for (const [reachedPath, requestRoot] of requestRoots) {
		for (const referencedPath of filesByPath.get(reachedPath)?.references ?? []) {
			if (!requestRoots.has(referencedPath)) {
				requestRoots.set(referencedPath, requestRoot)
			}
		}
	}

	// every reached file, the route files included
	return requestRoots
}
