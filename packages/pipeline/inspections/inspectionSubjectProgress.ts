// a finding pass's progress through its subjects: each session's share of the Budget, the move to the next subject, the
// files each session reads, and the fresh partition a full context starts

import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { type Anthropic, INSPECTION_OUTPUT_TOKENS } from "@carlnotes/models/models"
import { INSPECTION_FINDING_PASS_TIME_LIMIT_MS } from "../stageTimeouts"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { toSnapshotPath } from "./snapshotReadTools"

// what decides a session's subjects and its share: its pass, the kind's subjects, and whether one session reads them all
export type InspectionSessionSubjectsOptions = {
	pass: InspectionFindingPassCheckpoint
	inspectionSubjects: readonly InspectionSubject[]
	isCombinedSubjectRead: boolean
}

// a turn's pass and session, its message or null for a failed request, and the bytes its tool results added
type AdvanceInspectionSubjectOptions = InspectionSessionSubjectsOptions & {
	message: Anthropic.Beta.BetaMessage | null
	resultBytes: number
}

// a pass whose last session ended, with its ending and its subject
type FinishSubjectsOptions = InspectionSessionSubjectsOptions & {
	ending: NonNullable<InspectionFindingPassCheckpoint["ending"]>
	subjectIndex: number
}

/**
 * Returns the pass with its session's start spend and its time limit. A checkpoint without them takes the spend at
 * resume and a limit from now.
 */
export function toInspectionFindingPassWithLimits(
	pass: InspectionFindingPassCheckpoint,
): InspectionFindingPassCheckpoint {
	return {
		...pass,
		subjectStartSpentDollars: pass.subjectStartSpentDollars ?? pass.spentDollars,
		passDeadlineAt: pass.passDeadlineAt ?? Date.now() + INSPECTION_FINDING_PASS_TIME_LIMIT_MS,
	}
}

/**
 * Returns the session’s spending limit in dollars, weighted by the remaining subjects’ scope bytes.
 */
export function toInspectionSessionShareDollars({
	pass,
	inspectionSubjects,
	isCombinedSubjectRead,
}: InspectionSessionSubjectsOptions): number {
	// Divide remaining funds in proportion to each active scope.
	const subjectStartSpentDollars = pass.subjectStartSpentDollars ?? pass.spentDollars
	const isWholePassSession = pass.subjectIndex === undefined || isCombinedSubjectRead
	if (isWholePassSession) {
		return pass.budgetDollars
	}
	// Preserve historical shares for checkpoints without scope measurements.
	const scopeSizes = inspectionSubjects
		.slice(pass.subjectIndex)
		.map((subject) => Math.max(1, pass.usage.bySubject?.[subject]?.scopeBytes ?? 1))
	const subjectShare =
		(scopeSizes[0] ?? 1) / (scopeSizes.reduce((totalBytes, scopeBytes) => totalBytes + scopeBytes, 0) || 1)
	return subjectStartSpentDollars + (pass.budgetDollars - subjectStartSpentDollars) * subjectShare
}

/**
 * Returns whether the session has reached its spending limit or the pass has run past its time limit.
 */
export function isInspectionSessionAtLimit(options: InspectionSessionSubjectsOptions): boolean {
	return (
		isInspectionFindingPassPastDeadline(options.pass) ||
		options.pass.spentDollars >= toInspectionSessionShareDollars(options)
	)
}

/**
 * Returns the pass after a turn: an ended session moves to the next subject or ends the pass, and one that goes on
 * records the files it read.
 */
export function advanceInspectionSubject({
	pass,
	message,
	resultBytes,
	isCombinedSubjectRead,
	inspectionSubjects,
}: AdvanceInspectionSubjectOptions): InspectionFindingPassCheckpoint {
	// a single session has no next subject
	const { subjectIndex, ending } = pass
	if (subjectIndex === undefined) {
		return advanceSingleSession(pass, message)
	}

	// a session that goes on records its reads, and starts a fresh partition when its context is full
	if (!ending) {
		return message ? nextPartition(pass, message, resultBytes) : pass
	}

	// the last subject, a combined session, a spent Budget, or the time limit ends the pass
	const isLastSubject = subjectIndex + 1 >= inspectionSubjects.length
	const isPassAtLimit = pass.spentDollars >= pass.budgetDollars || isInspectionFindingPassPastDeadline(pass)
	if (isCombinedSubjectRead || isLastSubject || isPassAtLimit) {
		return finishSubjects({ pass, ending, subjectIndex, isCombinedSubjectRead, inspectionSubjects })
	}

	// record a subject that did not finish, keeping any gap across retries
	const subject = inspectionSubjects[subjectIndex]
	const isSubjectUnfinished = ending.status !== "finished"
	const unfinishedSubjects =
		isSubjectUnfinished && subject ? [...(pass.unfinishedSubjects ?? []), subject] : pass.unfinishedSubjects

	// start the next subject with a clean history, its own share, and no continuation yet
	return {
		...pass,
		unfinishedSubjects,
		isRetryingTruncatedTurn: false,
		subjectIndex: subjectIndex + 1,
		partition: 0,
		coveredPaths: [],
		indexLookups: [],
		completedRisks: [...(pass.completedRisks ?? []), ...ending.riskPlaces],
		messages: [],
		ending: null,
		subjectStartSpentDollars: pass.spentDollars,
		lastContinuationUnreadFileCount: undefined,
		stalledContinuationCount: undefined,
	}
}

// a single session records its reads until it ends, and then keeps the risk places of its continuations
function advanceSingleSession(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage | null,
): InspectionFindingPassCheckpoint {
	// a session that goes on records its reads
	const { ending } = pass
	if (!ending) {
		return message ? trackEvidence(pass, message) : pass
	}

	// an ended session is partial if its static checks were incomplete
	const riskPlaces = [...(pass.completedRisks ?? []), ...ending.riskPlaces]
	const status = pass.isStaticAnalysisIncomplete && ending.status === "finished" ? "partial" : ending.status
	return { ...pass, ending: { status, riskPlaces } }
}

// the pass's ending once its last session ends, with every subject it did not finish
function finishSubjects({
	pass,
	ending,
	subjectIndex,
	isCombinedSubjectRead,
	inspectionSubjects,
}: FinishSubjectsOptions): InspectionFindingPassCheckpoint {
	// a combined session completes every subject together, and an isolated session advances by one
	const risks = [...(pass.completedRisks ?? []), ...ending.riskPlaces]
	const nextSubjectIndex = ending.status === "finished" ? subjectIndex + 1 : subjectIndex
	const isEverySubjectFinished = isCombinedSubjectRead && ending.status === "finished"
	const remainingSubjects = isEverySubjectFinished ? [] : inspectionSubjects.slice(nextSubjectIndex)
	const unfinishedSubjects = [...(pass.unfinishedSubjects ?? []), ...remainingSubjects]

	// a finished last subject is not a complete inspection if a subject or the static checks were left unfinished
	let status = ending.status
	if (status === "finished" && (unfinishedSubjects.length || pass.isStaticAnalysisIncomplete)) {
		status = remainingSubjects.length ? "stoppedAtBudget" : "partial"
	}
	return { ...pass, unfinishedSubjects, ending: { ...ending, status, riskPlaces: risks } }
}

// whether the pass has run past the time it ends at
function isInspectionFindingPassPastDeadline(pass: InspectionFindingPassCheckpoint): boolean {
	return Date.now() >= (pass.passDeadlineAt ?? Number.POSITIVE_INFINITY)
}

// the pass with the files and the map lookups of the turn's tool calls that ran without an error added to its record
function trackEvidence(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
): InspectionFindingPassCheckpoint {
	// each tool call that looked up the map or read a file and has a result that is no error
	const successfulToolUseIds = toSuccessfulToolUseIds(pass)
	const coveredPathSet = new Set(pass.coveredPaths)
	const indexLookupSet = new Set(pass.indexLookups)
	for (const block of message.content) {
		if (block.type !== "tool_use" || !successfulToolUseIds.has(block.id)) {
			continue
		}

		// a map lookup is recorded by its prefix and start
		const toolInput = block.input as { prefix?: string; start?: number; path?: unknown }
		if (block.name === "readMap" && toolInput.prefix) {
			indexLookupSet.add(`${toolInput.prefix}#${toolInput.start ?? 0}`)
		}

		// a file read is recorded by its path as the snapshot keys it
		if (block.name === "readFile" && typeof toolInput.path === "string") {
			coveredPathSet.add(toSnapshotPath(toolInput.path))
		}
	}

	// limit the lookup history sent to the next partition
	return { ...pass, coveredPaths: [...coveredPathSet], indexLookups: [...indexLookupSet].slice(-60) }
}

// the ids of the tool calls whose results the pass's last message holds without an error. a truncated turn's calls
// never ran, so it has none
function toSuccessfulToolUseIds(pass: InspectionFindingPassCheckpoint): Set<string> {
	// the tool results the turn's calls were answered with
	const lastMessage = pass.messages.at(-1)
	if (lastMessage?.role !== "user" || typeof lastMessage.content === "string") {
		return new Set()
	}

	// the ones that are no error
	const successfulToolResults = lastMessage.content.filter((block) => block.type === "tool_result" && !block.is_error)
	return new Set(successfulToolResults.map((block) => (block.type === "tool_result" ? block.tool_use_id : "")))
}

// Reserve room for a full reply and the next request's framing.
export const INSPECTION_INPUT_LIMIT = 240000 - INSPECTION_OUTPUT_TOKENS - 4096

export function fitsInspectionContext(inputTokens: number, resultBytes: number): boolean {
	return inputTokens + resultBytes < INSPECTION_INPUT_LIMIT
}

// Count cached input and output that the next request will retain.
export function retainedInspectionTokens(usage: Anthropic.Beta.BetaUsage): number {
	return (
		usage.input_tokens +
		(usage.cache_creation_input_tokens ?? 0) +
		(usage.cache_read_input_tokens ?? 0) +
		usage.output_tokens
	)
}

// the pass with the turn's reads recorded, in a fresh partition if the next turn would not fit the context
function nextPartition(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
	resultBytes: number,
): InspectionFindingPassCheckpoint {
	const trackedPass = trackEvidence(pass, message)

	// keep the context while the next turn fits, and start a fresh partition once it does not
	if (fitsInspectionContext(retainedInspectionTokens(message.usage), resultBytes)) {
		return trackedPass
	}
	return { ...trackedPass, partition: (pass.partition ?? 0) + 1, messages: [] }
}
