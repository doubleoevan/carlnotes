// Performance, Code Quality and Security share a checkpointed pass over the selected snapshot.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { inspectModelCost } from "@carlnotes/models/budget"
import {
	completedInspectionCostDollars,
	recordInspectionTools,
	withInspectionStep,
} from "@carlnotes/models/inspectionModelCalls"
import { type Anthropic, readInspectionModelPrices } from "@carlnotes/models/models"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { toAgentReadinessLayout } from "./inspectionAgentReadiness"
import type { collectInspectionFindingCandidates } from "./inspectionCandidates"
import type { InspectionFindingPassCheckpoint, InspectionReadRange } from "./inspectionCheckpoint"
import { createInspectionCitations, type InspectionCitations } from "./inspectionCitations"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import {
	buildSharedInspectionPromptPrefix,
	buildUnscopedInspectionPrompts,
	canPoolInspectionSubjects,
	prepareInspectionFindingCandidates,
	toInspectionFinderMap,
} from "./inspectionFinderScope"
import { toAnsweredPass, toReportTool } from "./inspectionFindingAnswers"
import {
	buildInspectionFindingPassPrompts,
	toFindingPass,
	writeInspectionSubjectTask,
} from "./inspectionFindingPrompts"
import { addInspectionFindingTurnUsage, sendInspectionFindingPassTurn } from "./inspectionFindingTurn"
import {
	closeFindingPass,
	handleTurnFailure,
	requireDurablePass,
	shouldRetryFindingTurn,
	stopFindingPassAtBudget,
} from "./inspectionPassEnding"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { continueInspectionSession, toInspectionScopePaths } from "./inspectionSubjectContinuation"
import { runInspectionSubjectPool } from "./inspectionSubjectPool"
import {
	advanceInspectionSubject,
	isInspectionSessionAtLimit,
	toInspectionFindingPassWithLimits,
} from "./inspectionSubjectProgress"
import {
	addInspectionMapTool,
	type InspectionSessionEvidence,
	limitSessionMapIfEnabled,
	planInspectionSubjectSessions,
	remainingInspectionSubjects,
} from "./inspectionSubjectSessions"
import { mergeInspectionRanges, recordSubjectTurn } from "./inspectionSubjectUsage"
import type { InspectionContext } from "./readInspectionContext"
import { keepServerNames } from "./serverPlaceholders"
import { createSnapshotReadTools, runToolUses } from "./snapshotReadTools"
import { toUniqueInspectionFindings } from "./verifyInspectionFinding"

// what a finder reads, and the step it starts from
export type InspectionFinderOptions = {
	sharedArchitecture?: import("./readInspectionArchitecture").InspectionArchitecture
	scopedReads?: boolean
	pooledSubject?: {
		subjectIndex: number
		inspectionFindingCandidatesBySubject: Awaited<ReturnType<typeof collectInspectionFindingCandidates>> | undefined
		sharedPromptPrefix: InspectionSessionEvidence["prompts"]["system"]
	}
	// the snapshot's files as a model may read them, and the real name of each server placeholder in them
	modelFiles: Map<string, string>
	realNames?: ReadonlyMap<string, string>
	dependencyFiles?: Map<string, string>
	excerpts?: ReadonlyMap<string, string>
	stopRequested?: () => Promise<boolean>
	packageChangeRead?: import("./packageChangeFinder").PackageChangeRead
	readMode?: "full" | "incremental"
	inspectionKind: InspectionKind
	// the files that the pass may see and the source read of the whole snapshot that the files come from
	snapshotFiles: Map<string, string>
	sourceRead: InspectionSourceRead
	context: InspectionContext
	modulePaths: string[] | null
	litellmApiKey?: string
	// the Topic's active field notes, newest first, which the context ends with
	fieldNotes?: string[]
	// the pass so far, fresh or resumed, and the save after each step with the dollars that step cost
	pass: InspectionFindingPassCheckpoint
	savePass: (pass: InspectionFindingPassCheckpoint, stepDollars: number) => Promise<void>
	// the activity's cancellation, which stops the pass between steps and aborts a turn under way
	signal?: AbortSignal
}

/**
 * Runs the selected inspection kind’s finding pass from the step it is given until it ends, saving each step, and returns the ended pass
 * with its verified findings, one for each fingerprint, and the risk places of its final message.
 */
export async function runInspectionFindingPass(
	options: InspectionFinderOptions,
): Promise<InspectionFindingPassCheckpoint> {
	// the prompts, and the pass, which a fresh pass starts with the task line
	const { inspectionKind, snapshotFiles, litellmApiKey, savePass, signal } = options
	const map = toInspectionFinderMap(options)
	// Select the saved roster before planning each subject.
	const subjectRoster = remainingInspectionSubjects(inspectionKind, options.pass.resumedSubjects)
	const findingPass = toFindingPass(inspectionKind)
	const hasScopedReads = options.scopedReads ? Boolean(map) : false

	// the pass, with its session's share and its time limit
	let pass = toInspectionFindingPassWithLimits(options.pass)

	// the model can read the snapshot directly even if the preliminary checks failed
	const inspectionFindingCandidatesBySubject = await prepareInspectionFindingCandidates(options, pass)

	const {
		scopes: scopePathsBySubject,
		inspectionSubjects,
		firstScope: firstSubjectPaths,
		isCombinedSubjectRead,
	} = planInspectionSubjectSessions({
		roster: subjectRoster,
		pass,
		map,
		scoped: hasScopedReads,
		snapshotFiles,
		mode: options.readMode,
		inspectionFindingCandidatesBySubject,
	})
	if (hasScopedReads && !inspectionSubjects.length) {
		pass.ending = { status: pass.isStaticAnalysisIncomplete ? "partial" : "finished", riskPlaces: [] }
		await savePass(pass, 0)
		return pass
	}
	// Preserve old single-cursor histories and the combined incremental path.
	if (canPoolInspectionSubjects(options, pass, inspectionSubjects, isCombinedSubjectRead)) {
		const sharedPromptPrefix = await buildSharedInspectionPromptPrefix(options)
		return runInspectionSubjectPool(
			pass,
			inspectionSubjects,
			(session, save, subjectIndex) =>
				runInspectionFindingPass({
					...options,
					pooledSubject: {
						subjectIndex,
						inspectionFindingCandidatesBySubject: inspectionFindingCandidatesBySubject,
						sharedPromptPrefix: sharedPromptPrefix,
					},
					pass: session,
					savePass: save,
				}),
			savePass,
		)
	}
	const [{ template: subjectTemplate }, sessionEndRule] = await Promise.all([
		fetchPromptTemplate(findingPass.subjectPromptName),
		loadPromptFragment("inspection-session-end"),
	])
	// Use the same scope in the tool closures, prompt, continuation and report verifier.
	const sessionScope = {
		inspectionSubjects,
		isCombinedSubjectRead,
		scopePaths: firstSubjectPaths,
		inspectionFindingCandidatesBySubject,
	}
	const continueSession = (endedPass: InspectionFindingPassCheckpoint): Promise<InspectionFindingPassCheckpoint> =>
		continueInspectionSession({ ...sessionScope, pass: endedPass })
	// Build the shared prompts from the snapshot's files as a model may read them.
	const { modelFiles } = options
	const mapFilesByPath = new Map(map?.files.map((mapFile) => [mapFile.path, mapFile]))
	const sharedPrompts = await buildUnscopedInspectionPrompts(options, hasScopedReads, modelFiles, map)
	const { decisions: previousDecisions = [] } = pass
	const decisions = [...previousDecisions]
	let reportedInspectionFindings = pass.findings
	let acceptedSubjects: InspectionSubject[] = []
	// separate previous answers from pages that have yet to reach the model
	let citations: InspectionCitations | undefined
	let pendingVisibleRanges: InspectionReadRange[] = []
	let readPages: NonNullable<InspectionFindingPassCheckpoint["readRanges"]> = []

	function promptContext(
		inspectionSubject: InspectionSubject | undefined,
		shouldNarrowScope: boolean,
	): Pick<InspectionFinderOptions, "fieldNotes" | "context"> & { agentReadinessLayout?: string } {
		return {
			fieldNotes: shouldNarrowScope ? [] : options.fieldNotes,
			agentReadinessLayout:
				hasScopedReads && map && currentSubjects(inspectionSubject).includes("agentReadiness")
					? toAgentReadinessLayout(map, snapshotFiles, options.dependencyFiles)
					: undefined,
			context: shouldNarrowScope ? { releases: [], pages: [], costDollars: 0 } : options.context,
		}
	}
	function currentVisibleRanges(): InspectionReadRange[] {
		return pass.visibleRanges ?? []
	}
	// record only rejections supported by earlier pages
	function recordRejection(input: unknown): void {
		const decision = citations?.toRejectionDecision(input)
		if (decision) {
			decisions.push(decision)
		}
	}
	// expose a page only after all tool calls in its turn finish
	function mergeVisibleRanges(answer: InspectionFindingPassCheckpoint): void {
		if (pendingVisibleRanges.length) {
			answer.visibleRanges = mergeInspectionRanges(currentVisibleRanges(), pendingVisibleRanges)
		}
	}
	async function startEvidenceWindow(
		inspectionSubject: InspectionSubject | undefined,
	): Promise<InspectionSessionEvidence> {
		// Retain the original text only for the local verifier.
		const scopePaths = inspectionSubject
			? (scopePathsBySubject.get(inspectionSubject) ?? [])
			: toInspectionScopePaths({ snapshotFiles, repositoryMap: map })
		sessionScope.scopePaths = scopePaths
		// Apply the same permitted paths to source and redacted evidence.
		const allowedPaths = new Set(scopePaths)
		const rawScopeFiles = hasScopedReads
			? new Map([...snapshotFiles].filter(([filePath]) => allowedPaths.has(filePath)))
			: snapshotFiles
		const sessionFiles = hasScopedReads
			? new Map([...modelFiles].filter(([filePath]) => allowedPaths.has(filePath)))
			: modelFiles
		// limit the tool map to the same redacted files
		const sessionMap = limitSessionMapIfEnabled(map, sessionFiles)
		const sessionPrompts =
			sharedPrompts ??
			(await buildInspectionFindingPassPrompts({
				...options,
				snapshotFiles: sessionFiles,
				map: sessionMap,
				pass,
				...promptContext(inspectionSubject, hasScopedReads && rawScopeFiles.size !== snapshotFiles.size),
			}))
		// Keep area-specific evidence after the one stable cache breakpoint.
		if (options.pooledSubject) {
			const suffix = sessionPrompts.system.slice(1).map(({ type, text }) => ({ type, text }))
			sessionPrompts.system = [...options.pooledSubject.sharedPromptPrefix, ...suffix]
		}
		const subjects = hasScopedReads ? currentSubjects(inspectionSubject) : undefined
		citations = createInspectionCitations(sessionFiles, currentVisibleRanges, subjects, options.excerpts)
		const reportTool = toReportTool({
			citations,
			inspectionKind,
			sourceCandidates: options.sourceRead.candidates,
			snapshotFiles: rawScopeFiles,
			mapFilesByPath,
			onDecision: (decision) => decisions.push(decision),
			addInspectionFinding: (inspectionFinding) => {
				// keep the real names with the finding, because a report can be published without its snapshot
				keepServerNames(inspectionFinding, options.realNames)
				if (
					!reportedInspectionFindings.some(
						(priorInspectionFinding) => priorInspectionFinding.fingerprint === inspectionFinding.fingerprint,
					)
				) {
					acceptedSubjects.push(inspectionFinding.subject)
				}
				reportedInspectionFindings = toUniqueInspectionFindings([...reportedInspectionFindings, inspectionFinding])
			},
			permittedSubjects: subjects,
		})
		// Replace range and search tools together. The directory and map also see only permitted files.
		const sessionTools = [
			...createSnapshotReadTools(sessionFiles, (range) => pendingVisibleRanges.push(range)),
			reportTool,
		]
		if (sessionMap) {
			sessionTools.splice(
				1,
				2,
				...createEvidenceTools(
					sessionFiles,
					sessionMap,
					() => pass.messages.length,
					undefined,
					(readRange, visibleRange) => {
						readPages.push(readRange)
						if (visibleRange) {
							pendingVisibleRanges.push(visibleRange)
						}
					},
				),
			)
		}
		addInspectionMapTool(sessionTools, sessionMap)
		return {
			prompts: sessionPrompts,
			tools: sessionTools,
			fenceToolResult: toToolResultFence(sessionPrompts.taskLine, pass.nonce),
		}
	}

	function currentSubjects(inspectionSubject: InspectionSubject | undefined): readonly InspectionSubject[] {
		if (sessionScope.isCombinedSubjectRead) {
			return inspectionSubjects
		}
		return inspectionSubject ? [inspectionSubject] : []
	}
	async function retryAfterFailure(error: unknown): Promise<boolean> {
		// Stop before retrying a refused dispatch.
		const closedPass = closedInspectionPass(error)
		if (closedPass) {
			await closeFindingPass(pass, inspectionSubjects, savePass, closedPass.reason)
			return true
		}
		// Save progress before waiting for the provider.
		signal?.throwIfAborted()
		pass = await handleTurnFailure(error, pass, inspectionSubjects, savePass)
		if (shouldRetryFindingTurn(pass, inspectionSubjects.length, sessionScope.isCombinedSubjectRead)) {
			// Fall back to individual subjects on a failed combined read.
			sessionScope.isCombinedSubjectRead = false
			pass.messages = []
			await savePass(pass, 0)
			return true
		}

		return false
	}
	function recordTurn(
		inspectionSubject: InspectionSubject | undefined,
		previousUsage: InspectionFindingPassCheckpoint["usage"],
		stepDollars: number,
	): void {
		// Persist the next session or partition alongside its charge.
		if (hasScopedReads) {
			recordSubjectTurn({
				pass,
				subjects: currentSubjects(inspectionSubject),
				previous: previousUsage,
				dollars: stepDollars,
				pages: readPages,
				excerpts: options.excerpts,
				accepted: acceptedSubjects,
			})
		}
	}
	let evidenceWindow: Awaited<ReturnType<typeof startEvidenceWindow>> | undefined
	// Give an exhausted Budget precedence over a simultaneous Stop.
	async function shouldClose(): Promise<boolean> {
		signal?.throwIfAborted()
		if (await stopFindingPassAtBudget(pass, savePass, inspectionSubjects)) {
			return true
		}
		// Consult the durable request before spending.
		if (await options.stopRequested?.()) {
			await closeFindingPass(pass, inspectionSubjects, savePass, "stopped")
			return true
		}
		return false
	}
	async function startTurn(): Promise<{ window: InspectionSessionEvidence; subject: InspectionSubject | undefined }> {
		// start a new subject with a fresh evidence window.
		const subject = inspectionSubjects[pass.subjectIndex ?? -1]
		if (!evidenceWindow || !pass.messages.length) {
			evidenceWindow = await startEvidenceWindow(subject)
		}
		const { prompts: sessionPrompts } = evidenceWindow
		readPages = []
		pendingVisibleRanges = []
		acceptedSubjects = []

		if (!pass.messages.length) {
			// start with no citations from a different conversation
			pass.visibleRanges = []
			const task = subject
				? writeInspectionSubjectTask({ ...sessionScope, subjectTemplate, sessionEndRule, pass })
				: sessionPrompts.taskLine
			pass = { ...pass, messages: [{ role: "user", content: task }] }
		}
		return { window: evidenceWindow, subject }
	}
	// Move past an exhausted session without another debit.
	async function skipFailedTurn(stepNumber: number): Promise<void> {
		const failedPass = { ...pass, step: stepNumber, ending: { status: "partial" as const, riskPlaces: [] } }
		const continuedPass = await continueSession(failedPass)
		pass = advanceInspectionSubject({ ...sessionScope, pass: continuedPass, message: null, resultBytes: 0 })
		// Save the cursor without billing a refused request.
		await savePass(pass, 0)
	}

	// Check the session allowance before granting another tool call.
	while (!pass.ending) {
		if (await shouldClose()) {
			break
		}
		const {
			window: { prompts: sessionPrompts, tools: sessionTools, fenceToolResult },
			subject: inspectionSubject,
		} = await startTurn()
		const previousUsage = pass.usage

		// the step at the session's share of the Budget or past the time limit is its last, and the turn's model follows
		// the read mode
		const isLastStep = isInspectionSessionAtLimit({ ...sessionScope, pass })
		const role = options.readMode === "incremental" ? ("incrementalRead" as const) : ("fullRead" as const)
		const turn = {
			role,
			inspectionKind,
			litellmApiKey,
			prompts: sessionPrompts,
			tools: sessionTools,
			pass,
			isLastStep,
			signal,
			isCombinedSubjectRead: sessionScope.isCombinedSubjectRead,
		}
		const step = pass.step + 1
		await withInspectionStep(
			"finder",
			async () => {
				// a turn that exhausts its request retries starts its session again, keeping the findings so far
				let message: Anthropic.Beta.BetaMessage | null
				let prices: Awaited<ReturnType<typeof readInspectionModelPrices>> | undefined
				try {
					prices = await readInspectionModelPrices(inspectionKind, role)
					message = await sendInspectionFindingPassTurn(turn)
					pass = { ...pass, outageFailures: 0, outageSubject: undefined, outagePausedAt: undefined }
				} catch (error) {
					// Allow a new probe only after handling the failure.
					if (await retryAfterFailure(error)) {
						return
					}
					message = null
				}
				// Advance if the turn exhausted its attempts.
				if (!message || !prices) {
					await skipFailedTurn(step)
					return
				}

				// count each received turn even if its answer is refused or truncated
				const stepDollars = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
				pass = {
					...pass,
					step: pass.step + 1,
					spentDollars: pass.spentDollars + stepDollars,
					messages: [...pass.messages, { role: "assistant", content: message.content }],
					usage: addInspectionFindingTurnUsage(pass.usage, message),
				}

				// the turn's tool calls answered or its ending, kept going if the session's scope is not read
				const measurements: { name: string; resultBytes: number }[] = []
				const answerToolUses = (toolUses: Anthropic.Beta.BetaToolUseBlock[]): Anthropic.Beta.BetaMessageParam =>
					runToolUses(toolUses, sessionTools, fenceToolResult, measurements)
				try {
					const answeredPass = toAnsweredPass({
						pass,
						message,
						isLastStep,
						answerToolUses,
						onRejection: recordRejection,
					})
					mergeVisibleRanges(answeredPass)
					pass = await continueSession({ ...answeredPass, findings: reportedInspectionFindings })
				} catch (error) {
					// preserve verified siblings and the receipt if another tool or continuation failed.
					requireDurablePass(error)
					pass = { ...pass, findings: reportedInspectionFindings, ending: { status: "partial", riskPlaces: [] } }
				}

				// Include rejected siblings with the accepted reports and their shared charge.
				pass.decisions = [...decisions]
				recordTurn(inspectionSubject, previousUsage, stepDollars)
				// Count only pages returned by the tool, including successful members of a batch.
				pass.coveredPaths = [...new Set([...(pass.coveredPaths ?? []), ...readPages.map((page) => page.path)])]
				const resultBytes = measurements.reduce((sum, result) => sum + result.resultBytes, 0)
				pass = advanceInspectionSubject({ ...sessionScope, pass, message, resultBytes })
				await recordInspectionTools(measurements)
				await savePass(pass, stepDollars)
			},
			options.pooledSubject ? step * 32 + options.pooledSubject.subjectIndex : step,
			sessionScope.isCombinedSubjectRead ? "incremental" : inspectionSubject,
		)
	}
	return pass
}
