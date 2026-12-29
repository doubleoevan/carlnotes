import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { withInspectionBatch } from "@carlnotes/models/inspectionModelCalls"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { hasDeferredInspectionWrite, type InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { emptyInspectionTurnUsage, mergeInspectionRanges, usageCounters } from "./inspectionSubjectUsage"
import { toUniqueInspectionFindings } from "./verifyInspectionFinding"

export type InspectionSubjectSession = Pick<
	InspectionFindingPassCheckpoint,
	| "outageFailures"
	| "step"
	| "partition"
	| "indexLookups"
	| "messages"
	| "visibleRanges"
	| "lastContinuationUnreadFileCount"
	| "stalledContinuationCount"
	| "isRetryingTruncatedTurn"
	| "ending"
	| "completedRisks"
>
type RunInspectionSubject = (
	pass: InspectionFindingPassCheckpoint,
	save: InspectionFinderOptions["savePass"],
	index: number,
) => Promise<InspectionFindingPassCheckpoint>

/**
 * Serializes checkpoint writes while allowing paid siblings to drain after a failure.
 */
export function inspectionWriteQueue(): (work: () => Promise<void>) => Promise<void> {
	let pendingWrite = Promise.resolve()
	return (work) => {
		const nextWrite = pendingWrite.then(work)
		// Keep paid siblings queued even if the preceding writer needs a drain.
		pendingWrite = nextWrite.catch(() => {})
		return nextWrite
	}
}

function toSubjectSession(pass: InspectionFindingPassCheckpoint): InspectionSubjectSession {
	const {
		step,
		partition,
		indexLookups,
		lastContinuationUnreadFileCount,
		stalledContinuationCount,
		isRetryingTruncatedTurn,
		ending,
		completedRisks,
	} = pass
	const messages = ending?.status === "finished" ? [] : pass.messages
	return {
		outageFailures: pass.outageFailures,
		step,
		partition,
		indexLookups,
		lastContinuationUnreadFileCount,
		stalledContinuationCount,
		isRetryingTruncatedTurn,
		ending,
		completedRisks,
		messages,
		visibleRanges: messages.length ? pass.visibleRanges : undefined,
	}
}

function startSubjectPass(
	findingPass: InspectionFindingPassCheckpoint,
	subject: InspectionSubject,
	shareDollars: number,
): InspectionFindingPassCheckpoint {
	// Keep only this area's usage and validated read set in its working copy.
	const savedSession = findingPass.sessions?.[subject]
	const previousUsage = findingPass.usage.bySubject?.[subject]
	if (!previousUsage) {
		throw new Error("Missing scoped usage")
	}
	const readPaths = findingPass.subjectReads?.[subject] ?? []
	const usage = { ...emptyInspectionTurnUsage(), bySubject: { [subject]: { ...previousUsage } } }
	// Resume an exhausted session with its history and newly available funds.
	return {
		...findingPass,
		sessions: undefined,
		step: 0,
		messages: [],
		visibleRanges: undefined,
		...savedSession,
		ending: null,
		usage,
		subjectIndex: 0,
		budgetDollars: previousUsage.dollars + shareDollars,
		spentDollars: previousUsage.dollars,
		subjectStartSpentDollars: previousUsage.dollars,
		resumedSubjects: [subject],
		unfinishedSubjects: [],
		activeSubjects: [subject],
		subjectReads: { [subject]: [...readPaths] },
		coveredPaths: [...readPaths],
		readRanges: [],
		decisions: [],
		findings: findingPass.findings.filter((finding) => finding.subject === subject),
		isStaticAnalysisIncomplete: false,
		outagePausedAt: undefined,
		outageFailures: savedSession?.outageFailures ?? 0,
	}
}

function mergeSubjectPass(
	findingPass: InspectionFindingPassCheckpoint,
	subject: InspectionSubject,
	subjectPass: InspectionFindingPassCheckpoint,
	stepDollars: number,
): InspectionFindingPassCheckpoint {
	// Merge usage from the current subject into the latest checkpoint.
	const sessions = { ...findingPass.sessions, [subject]: toSubjectSession(subjectPass) }
	const bySubject = { ...findingPass.usage.bySubject, ...structuredClone(subjectPass.usage.bySubject) }
	const usage = { ...findingPass.usage, bySubject }
	for (const counterName of usageCounters) {
		usage[counterName] = Object.values(bySubject).reduce(
			(counterTotal, subjectUsage) => counterTotal + subjectUsage[counterName],
			0,
		)
	}
	// Coalesce overlapping lines across areas for the score denominator.
	const readRanges = mergeInspectionRanges(findingPass.readRanges, subjectPass.readRanges)
	const subjectReads = { ...findingPass.subjectReads, ...subjectPass.subjectReads }
	const findings = toUniqueInspectionFindings([...findingPass.findings, ...subjectPass.findings])
	const step = findingPass.step + subjectPass.step - (findingPass.sessions?.[subject]?.step ?? 0)
	const unfinishedSubjects = findingPass.activeSubjects?.filter(
		(subjectName) => sessions[subjectName]?.ending?.status !== "finished",
	)
	return {
		...findingPass,
		step,
		sessions,
		usage,
		subjectReads,
		readRanges,
		findings,
		// A subject resends its previous decisions on every turn. Keep each object once.
		decisions: [...new Set([...(findingPass.decisions ?? []), ...(subjectPass.decisions ?? [])])],
		unfinishedSubjects,
		isStaticAnalysisIncomplete: findingPass.isStaticAnalysisIncomplete || subjectPass.isStaticAnalysisIncomplete,
		spentDollars: findingPass.spentDollars + stepDollars,
		// Preserve the longest active streak. Each area's own retries trigger its pause.
		outageFailures: Math.max(0, ...Object.values(sessions).map((session) => session?.outageFailures ?? 0)),
		outagePausedAt: subjectPass.outagePausedAt ?? findingPass.outagePausedAt,
	}
}

/**
 * Divides the spending limit by scope and redistributes unused shares across subject sessions.
 */
export async function runInspectionSubjectPool(
	initialPass: InspectionFindingPassCheckpoint,
	subjects: readonly InspectionSubject[],
	runSubject: RunInspectionSubject,
	save: InspectionFinderOptions["savePass"],
): Promise<InspectionFindingPassCheckpoint> {
	let findingPass: InspectionFindingPassCheckpoint = {
		...initialPass,
		sessions: initialPass.sessions ?? {},
		outagePausedAt: undefined,
	}
	const queueCheckpointWrite = inspectionWriteQueue()
	let pendingSubjects = subjects.filter(
		(subjectName) =>
			!findingPass.sessions?.[subjectName]?.ending ||
			findingPass.sessions[subjectName]?.ending?.status === "stoppedAtBudget",
	)
	const subjectWeight = (subjectName: InspectionSubject): number =>
		Math.max(1, findingPass.usage.bySubject?.[subjectName]?.scopeBytes ?? 0)
	// Start the other subjects after the first checkpoint or the first session’s exit.
	const prefixReady = Promise.withResolvers<void>()
	let sessionFailure: unknown
	async function runSubjectRound(): Promise<void> {
		const availableDollars = findingPass.budgetDollars - findingPass.spentDollars
		const totalSubjectWeight = pendingSubjects.reduce(
			(totalBytes, subjectName) => totalBytes + subjectWeight(subjectName),
			0,
		)
		// Limit simultaneous subject reads to three.
		await runWithConcurrency(pendingSubjects, 3, async (subject, index) => {
			if (index) {
				await prefixReady.promise
			}
			if (sessionFailure) {
				return
			}
			// Keep the model call's async context through the queued transaction.
			const subjectPass = startSubjectPass(
				findingPass,
				subject,
				(availableDollars * subjectWeight(subject)) / totalSubjectWeight,
			)
			const saveSubjectPass: InspectionFinderOptions["savePass"] = (pass, stepDollars) =>
				queueCheckpointWrite(async () => {
					const mergedPass = mergeSubjectPass(findingPass, subject, pass, stepDollars)
					try {
						await save(mergedPass, stepDollars)
						findingPass = mergedPass
					} catch (error) {
						// Include the turn only when the store guarantees its receipt precedes any sibling's commit.
						if (hasDeferredInspectionWrite(mergedPass)) {
							findingPass = mergedPass
						}
						// Block fresh sessions while other accepted calls drain.
						sessionFailure ??= error
						throw error
					}
					prefixReady.resolve()
				})
			// Finish active writes before propagating a provider pause.
			try {
				await runSubject(subjectPass, saveSubjectPass, subjects.indexOf(subject))
			} catch (error) {
				sessionFailure ??= error
			} finally {
				prefixReady.resolve()
			}
		})
		// Release the worker once the current calls settle.
		if (sessionFailure) {
			throw sessionFailure
		}
	}
	// Redistribute until no area can use more funds, or the global guard fires.
	while (
		pendingSubjects.length &&
		findingPass.spentDollars < findingPass.budgetDollars &&
		Date.now() < (findingPass.passDeadlineAt ?? Infinity)
	) {
		const previousSpendDollars = findingPass.spentDollars
		await withInspectionBatch(runSubjectRound)
		pendingSubjects = pendingSubjects.filter(
			(subjectName) => findingPass.sessions?.[subjectName]?.ending?.status === "stoppedAtBudget",
		)
		if (findingPass.spentDollars <= previousSpendDollars) {
			break
		}
	}
	// Publish one ending and keep an unfinished area visible even after a restart.
	const unfinishedSubjects = subjects.filter(
		(subjectName) => findingPass.sessions?.[subjectName]?.ending?.status !== "finished",
	)
	const riskPlaces = subjects.flatMap((subjectName) => findingPass.sessions?.[subjectName]?.ending?.riskPlaces ?? [])
	const status = pendingSubjects.length
		? "stoppedAtBudget"
		: unfinishedSubjects.length || findingPass.isStaticAnalysisIncomplete
			? "partial"
			: "finished"
	// Retire the conversations only when the entire pass has closed.
	const completedPass: InspectionFindingPassCheckpoint = {
		...findingPass,
		unfinishedSubjects,
		ending: { status, riskPlaces },
		sessions: undefined,
	}
	await save(completedPass, 0)
	return completedPass
}
