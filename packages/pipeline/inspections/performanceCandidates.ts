// the Performance candidates of a read. each candidate is a line that the source reader's rules found.
// the candidate names the route file that reaches the line, or the line's own file
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import { isPhpPath } from "./inspectionFileRules"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import {
	type InspectionFindingCandidate,
	MAX_PROMPT_CANDIDATES,
	takeCandidatesInTurns,
	toFileCheckName,
} from "./inspectionStaticChecks"
import { isRubyPath } from "./rubyFilePaths"
import { countCandidates } from "./staticCheckCounts"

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
		/\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(candidate.path)
	)
}

// the checks of a database call. a blocking call on the same line replaces these checks
const DATABASE_CHECK_NAMES = new Set(["loopQuery", "unboundedRead"])

type CollectPerformanceCandidatesOptions = {
	sourceCandidates: readonly SourceReaderCandidate[]
	staticChecksStartedAtMs?: number
	// the map whose routes reach the candidates. no blocking call is on a request path without the map
	repositoryMap?: InspectionRepositoryMap
	allLeads?: boolean
	// the paths of each subject's candidates. every path is added even past the limit of a prompt
	candidatePathsBySubject?: ReadonlyMap<InspectionSubject, Set<string>>
}

/**
 * Rank all Performance leads or select the first hundred for each ordinary subject prompt.
 */
export function collectPerformanceCandidates({
	sourceCandidates,
	repositoryMap,
	candidatePathsBySubject,
	allLeads = false,
	staticChecksStartedAtMs = performance.now(),
}: CollectPerformanceCandidatesOptions): Map<InspectionSubject, InspectionFindingCandidate<"performance">[]> {
	// keep the blocking calls on a request path and the other candidates that no blocking call replaces
	const queuedJobPaths = new Set(sourceCandidates.filter(isQueuedJob).map(({ path }) => path))
	const requestRoots = repositoryMap ? toRequestRoots(repositoryMap, queuedJobPaths) : new Map<string, string>()
	const keptCandidates = keepRequestCandidates(sourceCandidates, requestRoots)

	// Rank each subject independently.
	const candidatesBySubject = new Map<InspectionSubject, InspectionFindingCandidate<"performance">[]>()
	let candidateCount = 0
	for (const [subject, subjectCandidates] of Map.groupBy(
		keptCandidates,
		(sourceCandidate) => sourceCandidate.subject,
	)) {
		// record every candidate's path for incremental planning, even past the limit of the subject's prompt
		for (const { path } of subjectCandidates) {
			candidatePathsBySubject?.get(subject)?.add(path)
		}

		// name the route file that each candidate is reached from, or the candidate's own file
		const promptCandidates = pickPromptCandidates(subjectCandidates, requestRoots, allLeads)
		candidateCount += promptCandidates.length
		candidatesBySubject.set(
			subject,
			promptCandidates.map(({ path, line, checkName, checkObservation, queryPath, queryLine }) => ({
				subject,
				path,
				line,
				checkName: checkName as InspectionFindingCandidate<"performance">["checkName"],
				entry: requestRoots.get(path) ?? path,
				...((checkName === "workerQueue" || subject === "frontendRenderingAndBundle") && checkObservation
					? { checkObservation }
					: {}),
				...(queryPath ? { queryPath, queryLine } : {}),
			})),
		)
	}
	countCandidates(candidateCount, staticChecksStartedAtMs)
	return candidatesBySubject
}

// the candidates that a subject's prompt holds. all of them keep the reader's order unless there are more than the
// prompt holds. then the ones that matter most come first
function pickPromptCandidates(
	subjectCandidates: SourceReaderCandidate[],
	requestRoots: Map<string, string>,
	allLeads: boolean,
): SourceReaderCandidate[] {
	if (subjectCandidates.length <= MAX_PROMPT_CANDIDATES) {
		return subjectCandidates
	}

	// put code that a request reaches first, then a query in a loop, and then the first candidate of each file
	const toCandidateRank = (sourceCandidate: SourceReaderCandidate): number =>
		(requestRoots.has(sourceCandidate.path) ? 0 : 2) + (sourceCandidate.checkName === "loopQuery" ? 0 : 1)
	return takeCandidatesInTurns(subjectCandidates, toFileCheckName)
		.sort((firstCandidate, secondCandidate) => toCandidateRank(firstCandidate) - toCandidateRank(secondCandidate))
		.slice(0, allLeads ? subjectCandidates.length : MAX_PROMPT_CANDIDATES)
}

// a blocking call counts on a request path alone, where it replaces a database check on its line
function keepRequestCandidates(
	sourceCandidates: readonly SourceReaderCandidate[],
	requestRoots: Map<string, string>,
): SourceReaderCandidate[] {
	// the lines with a blocking call that a request reaches
	const blockingLines = new Set(
		sourceCandidates
			.filter(
				({ checkName, path, subject }) =>
					subject !== "frontendRenderingAndBundle" && checkName === "blockingRequest" && requestRoots.has(path),
			)
			.map(({ path, line }) => `${path}:${line}`),
	)

	// every other check stands by itself
	return sourceCandidates.filter(({ subject, checkName, path, line, checkObservation }) => {
		// Retain a page wait without a server request root.
		if (checkName === "blockingRequest" && subject === "frontendRenderingAndBundle") {
			return !!checkObservation?.startsWith("Independent page requests")
		}
		const isOnBlockingLine = blockingLines.has(`${path}:${line}`)
		// Keep unrelated database checks outside the blocking lines.
		return checkName === "blockingRequest"
			? isOnBlockingLine
			: subject !== "databaseQueries" || !isOnBlockingLine || !DATABASE_CHECK_NAMES.has(checkName)
	})
}

// check whether a candidate is the class of a queued job in PHP or Ruby. its observation names the queue type that a PHP
// class implements and that a Ruby class extends or includes. a job of Resque has a queue and a method instead
function isQueuedJob({ checkName, path, checkObservation = "" }: SourceReaderCandidate): boolean {
	if (checkName !== "workerQueue") {
		return false
	}

	// match the words that each language's reader writes
	return (
		(isPhpPath(path) && checkObservation.includes(" implements ")) ||
		(isRubyPath(path) && / < |@queue\b/.test(checkObservation))
	)
}

// each file that a request reaches and the route file that the file is reached from. a request never waits for a job
// that it puts on a queue, so the job and the code that only the job uses are not reached. a request waits for a job
// that it runs itself, which the map shows as a call of the job's perform method
function toRequestRoots(
	repositoryMap: InspectionRepositoryMap,
	queuedJobPaths: ReadonlySet<string>,
): Map<string, string> {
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
		const { references = [], calls = [] } = filesByPath.get(reachedPath) ?? {}
		const jobPathsRunAtOnce = new Set(calls.filter(({ name }) => name === "perform").map(({ path }) => path))

		// leave out a job that the file only puts on its queue
		for (const referencedPath of references) {
			const isQueuedJob = queuedJobPaths.has(referencedPath) && !jobPathsRunAtOnce.has(referencedPath)
			if (!requestRoots.has(referencedPath) && !isQueuedJob) {
				requestRoots.set(referencedPath, requestRoot)
			}
		}
	}

	// every reached file, the route files included
	return requestRoots
}
