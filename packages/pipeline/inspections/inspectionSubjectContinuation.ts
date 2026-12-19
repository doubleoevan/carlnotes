// a finding pass session's scope and its continuation: a session that ends before it reads every file in its scope is
// reminded of the files left or started again, until it makes no progress three times in a row
import { INSPECTION_SUBJECT_NAMES, type InspectionSubject } from "@carlnotes/contracts/inspections"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { inspectionSubjectPaths } from "./inspectionScopes"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { type InspectionSessionSubjectsOptions, isInspectionSessionAtLimit } from "./inspectionSubjectProgress"

// the most unread paths one continuation prompt names
const CONTINUATION_PROMPT_PATH_COUNT = 40

// the continuations in a row without a new read in scope that end a session
const STALLED_CONTINUATION_LIMIT = 3

// the session that may go on and what it reads: its subjects, its scope, and its possible issues
export type ContinueInspectionSessionOptions = InspectionSessionSubjectsOptions & InspectionSessionScopeOptions

// a session's scope in reading order and the possible issues of each subject
type InspectionSessionScopeOptions = {
	scopePaths: string[]
	inspectionFindingCandidatesBySubject?: ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>
}

/**
 * Returns the session's pass, kept going if its share of the Budget is left and it ended with files in its scope unread
 * or on a refused, failed, or truncated turn.
 */
export async function continueInspectionSession(
	options: ContinueInspectionSessionOptions,
): Promise<InspectionFindingPassCheckpoint> {
	// a session still reading and one stopped at its share keep their ending
	const { pass, scopePaths } = options
	const { ending } = pass
	if (!ending || ending.status === "stoppedAtBudget") {
		return pass
	}

	// a final message after the whole scope is read ends the session
	const sessionSubjects = toInspectionSessionSubjects(options)
	const unreadPaths = toUnreadInspectionScopePaths({ ...options, sessionSubjects })
	if (ending.status === "finished" && !unreadPaths.length) {
		return pass
	}

	// a session at its share of the Budget or past the pass's time limit ends, unfinished with files unread
	if (isInspectionSessionAtLimit(options)) {
		return ending.status === "finished" ? { ...pass, ending: { ...ending, status: "stoppedAtBudget" } } : pass
	}

	// count the continuation, which starts again at one once fewer files in scope are unread, and end a session that
	// makes no progress
	const isReadSinceContinuation =
		unreadPaths.length < (pass.lastContinuationUnreadFileCount ?? Number.POSITIVE_INFINITY)
	const stalledContinuationCount = isReadSinceContinuation ? 1 : (pass.stalledContinuationCount ?? 0) + 1
	if (stalledContinuationCount >= STALLED_CONTINUATION_LIMIT) {
		return { ...pass, ending: { ...ending, status: "partial" } }
	}

	// keep the risk places the ending named, and record the continuation
	const continuedPass: InspectionFindingPassCheckpoint = {
		...pass,
		ending: null,
		completedRisks: [...(pass.completedRisks ?? []), ...ending.riskPlaces],
		lastContinuationUnreadFileCount: unreadPaths.length,
		stalledContinuationCount,
	}

	// a refused, failed, or truncated session, and one whose final message is empty, starts again in a fresh
	// conversation that keeps its record of reads
	if (ending.status !== "finished" || isEmptyFinalMessage(pass)) {
		return { ...continuedPass, messages: [], partition: (pass.partition ?? 0) + 1, isRetryingTruncatedTurn: false }
	}

	// a final message is answered with the files to read next
	const { prompt: reminder } = await buildInspectionSubjectContinuationPrompt({
		subjectName: toInspectionSessionSubjectNames(sessionSubjects),
		unreadPaths,
		scopeFileCount: scopePaths.length,
	})
	return { ...continuedPass, messages: [...pass.messages, { role: "user", content: reminder }] }
}

// the reminder's subject, the session's unread paths in reading order, and how many files its scope holds
type BuildInspectionSubjectContinuationPromptOptions = {
	subjectName: string
	unreadPaths: string[]
	scopeFileCount: number
}

/**
 * Builds the reminder that names a session's unread files, the possible issues' files first.
 */
export async function buildInspectionSubjectContinuationPrompt({
	subjectName,
	unreadPaths,
	scopeFileCount,
}: BuildInspectionSubjectContinuationPromptOptions): Promise<BuiltPrompt> {
	// the reminder and the rule for when the session ends
	const [{ template, name, registryPrompt }, sessionEndRule] = await Promise.all([
		fetchPromptTemplate("continue-inspection-subject"),
		loadPromptFragment("inspection-session-end"),
	])

	// write the reminder with the first unread paths fenced as data
	const unreadFileCount = String(unreadPaths.length)
	const prompt = writePrompt(
		template,
		{ unreadPaths: unreadPaths.slice(0, CONTINUATION_PROMPT_PATH_COUNT).join("\n") },
		{ subject: subjectName, unreadFileCount, scopeFileCount: String(scopeFileCount), sessionEndRule },
	)
	return { prompt, name, registryPrompt }
}

type InspectionScopePathsOptions = {
	snapshotFiles: Map<string, string>
	repositoryMap?: InspectionRepositoryMap
	inspectionSubject?: InspectionSubject
	candidates?: readonly InspectionFindingCandidate[] | null
}

/**
 * Orders the permitted paths by caller count, then by path.
 */
export function toInspectionScopePaths({
	snapshotFiles,
	repositoryMap,
	inspectionSubject,
	candidates: inspectionFindingCandidates,
}: InspectionScopePathsOptions): string[] {
	// count each mapped file's callers, and sort the paths by that count, then by path
	const callerCountByPath = new Map(repositoryMap?.files.map((mapFile) => [mapFile.path, mapFile.callers.length]))
	const leads = new Set(inspectionFindingCandidates?.map((candidate) => candidate.path))
	const toCallerCount = (path: string): number => callerCountByPath.get(path) ?? 0
	const scopePaths = inspectionSubject
		? inspectionSubjectPaths({
				subject: inspectionSubject,
				files: snapshotFiles,
				map: repositoryMap,
				candidates: inspectionFindingCandidates,
			})
		: snapshotFiles.keys()
	return [...scopePaths].sort(
		(firstPath, secondPath) =>
			Number(leads.has(secondPath)) - Number(leads.has(firstPath)) ||
			toCallerCount(secondPath) - toCallerCount(firstPath) ||
			firstPath.localeCompare(secondPath),
	)
}

/**
 * Returns the subjects one session reads: its own subject, or every subject for a combined or single session.
 */
export function toInspectionSessionSubjects({
	pass,
	inspectionSubjects,
	isCombinedSubjectRead,
}: InspectionSessionSubjectsOptions): readonly InspectionSubject[] {
	// a subject session reads its own subject, and every other session reads them all
	const sessionSubject = pass.subjectIndex === undefined ? undefined : inspectionSubjects[pass.subjectIndex]
	return sessionSubject && !isCombinedSubjectRead ? [sessionSubject] : inspectionSubjects
}

/**
 * Returns the names of a session's subjects as its prompts name them.
 */
export function toInspectionSessionSubjectNames(sessionSubjects: readonly InspectionSubject[]): string {
	return sessionSubjects.map((inspectionSubject) => INSPECTION_SUBJECT_NAMES[inspectionSubject]).join(", ")
}

// a session's record of reads, its subjects, and its scope
type ToUnreadInspectionScopePathsOptions = InspectionSessionScopeOptions & {
	pass: InspectionFindingPassCheckpoint
	sessionSubjects: readonly InspectionSubject[]
}

/**
 * Returns the scope's unread paths in reading order: the session's possible issues' files first, then the scope's own
 * order.
 */
export function toUnreadInspectionScopePaths({
	pass,
	sessionSubjects,
	scopePaths,
	inspectionFindingCandidatesBySubject,
}: ToUnreadInspectionScopePathsOptions): string[] {
	// the candidates' paths in scope, then every path in scope, each once
	const scopePathSet = new Set(scopePaths)
	const inspectionFindingCandidatePaths = sessionSubjects.flatMap((inspectionSubject) =>
		(inspectionFindingCandidatesBySubject?.get(inspectionSubject) ?? []).flatMap((inspectionFindingCandidate) =>
			"matchingFilePath" in inspectionFindingCandidate && inspectionFindingCandidate.matchingFilePath
				? [inspectionFindingCandidate.path, inspectionFindingCandidate.matchingFilePath]
				: [inspectionFindingCandidate.path],
		),
	)
	const scopeInspectionFindingCandidatePaths = inspectionFindingCandidatePaths.filter(
		(inspectionFindingCandidatePath) => scopePathSet.has(inspectionFindingCandidatePath),
	)
	const orderedPaths = new Set([...scopeInspectionFindingCandidatePaths, ...scopePaths])

	// the ones the session has not read
	const coveredPathSet = new Set(pass.coveredPaths)
	return [...orderedPaths].filter((path) => !coveredPathSet.has(path))
}

// whether the session's last message is the model's and holds no text, which a later request could not send back
function isEmptyFinalMessage(pass: InspectionFindingPassCheckpoint): boolean {
	// a final message of the model's only
	const lastMessage = pass.messages.at(-1)
	if (lastMessage?.role !== "assistant") {
		return false
	}

	// a message with no text, such as one of only thinking
	if (typeof lastMessage.content === "string") {
		return !lastMessage.content.trim()
	}
	return !lastMessage.content.some((block) => block.type === "text" && block.text.trim())
}
