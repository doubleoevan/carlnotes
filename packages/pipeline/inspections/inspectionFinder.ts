// Performance, Code Quality and Security share a checkpointed pass over the selected snapshot.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspections"
import { inspectModelCost } from "@carlnotes/models/budget"
import { recordInspectionTools, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { type Anthropic, readInspectionModelPrices } from "@carlnotes/models/models"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import {
	buildInspectionFindingPassPrompts,
	type InspectionFindingPass,
	toFindingPass,
	writeInspectionSubjectTask,
} from "./inspectionFindingPrompts"
import { toFindingReportSchema } from "./inspectionFindingReports"
import { addInspectionFindingTurnUsage, sendInspectionFindingPassTurn } from "./inspectionFindingTurn"
import { buildInspectionMap, type InspectionRepositoryMap, readModuleIndex } from "./inspectionRepositoryMap"
import { type InspectionFindingCandidate, runPerformanceStaticChecks } from "./inspectionStaticChecks"
import { continueInspectionSession, toInspectionScopePaths } from "./inspectionSubjectContinuation"
import {
	advanceInspectionSubject,
	isInspectionSessionAtLimit,
	toInspectionFindingPassWithLimits,
} from "./inspectionSubjectProgress"
import { type RiskPlace, riskPlace } from "./readInspectionArchitecture"
import type { InspectionContext } from "./readInspectionContext"
import { createSnapshotReadTools, type InspectionTool, runToolUses, toInspectionTool } from "./snapshotReadTools"
import {
	toUniqueInspectionFindings,
	type VerifiedInspectionFinding,
	verifyInspectionFinding,
} from "./verifyInspectionFinding"

// the loop's final message: the risk places of a mechanism that reaches outside the module paths
const finalMessage = z.object({ riskPlaces: z.array(riskPlace).optional() })

// what a finder reads, and the step it starts from
export type InspectionFinderOptions = {
	packageChangeRead?: import("./packageChangeFinder").PackageChangeRead
	readMode?: "full" | "incremental"
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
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
	const map = options.pass.subjectIndex === undefined ? undefined : buildInspectionMap(snapshotFiles)
	const inspectionSubjects = INSPECTION_KINDS[inspectionKind].subjects
	const findingPass = toFindingPass(inspectionKind)
	const scopePaths = toInspectionScopePaths(snapshotFiles, map)

	// the pass, with its session's share and its time limit
	let pass = toInspectionFindingPassWithLimits(options.pass)

	// the model can read the snapshot directly even if the preliminary checks failed
	const inspectionFindingCandidatesBySubject = await collectInspectionFindingCandidates(
		findingPass,
		snapshotFiles,
		map,
	).catch((error) => {
		signal?.throwIfAborted()
		reportErrorName(error, "inspection", { read: "staticChecks" })
		pass = { ...pass, isStaticAnalysisIncomplete: true }
		return undefined
	})

	// prepare the shared instructions before the first subject
	const isCombinedSubjectRead = shouldCombineInspectionSubjects(options.readMode, map)
	const prompts = await buildInspectionFindingPassPrompts({ ...options, map })
	const [{ template: subjectTemplate }, sessionEndRule] = await Promise.all([
		fetchPromptTemplate(findingPass.subjectPromptName),
		loadPromptFragment("inspection-session-end"),
	])

	// the four tools, where a report adds a verified finding to the findings the next save keeps
	let reportedInspectionFindings = pass.findings
	const reportTool = toReportTool(inspectionKind, snapshotFiles, (inspectionFinding) => {
		reportedInspectionFindings = toUniqueInspectionFindings([...reportedInspectionFindings, inspectionFinding])
	})
	const tools = [...createSnapshotReadTools(snapshotFiles), reportTool]
	// A fresh session cannot refer back to evidence in a previous subject or partition.
	function startEvidenceWindow(): void {
		if (map) {
			tools.splice(1, 2, ...createEvidenceTools(snapshotFiles, map, () => pass.messages.length))
		}
	}
	startEvidenceWindow()

	// the map lookup, if the pass reads by subject
	if (map) {
		tools.push(
			toInspectionTool({
				name: "readMap",
				description:
					"Look up declarations and dependencies by exact file or directory prefix. Use ./ for top-level files. Continue with next within the same prefix.",
				inputSchema: z.strictObject({
					prefix: z.string().min(1).max(4096),
					start: z.number().int().nonnegative().optional(),
				}),
				run: ({ prefix, start = 0 }) => ({ text: readModuleIndex(map, prefix, start), isError: false }),
			}),
		)
	}
	const fenceToolResult = toToolResultFence(prompts.taskLine, pass.nonce)

	// what each session reads: its subjects, its scope, and its possible issues
	const sessionSubjects = { inspectionSubjects, isCombinedSubjectRead }
	const sessionScope = { ...sessionSubjects, scopePaths, inspectionFindingCandidatesBySubject }
	const subjectTaskOptions = { ...sessionScope, subjectTemplate, sessionEndRule }

	// keep a session going that ended with files in its scope unread
	const continueSession = (endedPass: InspectionFindingPassCheckpoint): Promise<InspectionFindingPassCheckpoint> =>
		continueInspectionSession({ ...sessionScope, pass: endedPass })

	// one step at a time until the pass ends. the step at the session's share of the Budget may call no tool
	while (!pass.ending) {
		signal?.throwIfAborted()
		const subject = pass.subjectIndex === undefined ? undefined : inspectionSubjects[pass.subjectIndex]
		if (!pass.messages.length) {
			startEvidenceWindow()
			const task = subject ? writeInspectionSubjectTask({ ...subjectTaskOptions, pass }) : prompts.taskLine
			pass = { ...pass, messages: [{ role: "user", content: task }] }
		}

		// the step at the session's share of the Budget or past the time limit is its last, and the turn's model follows
		// the read mode
		const isLastStep = isInspectionSessionAtLimit({ ...sessionSubjects, pass })
		const role = options.readMode === "incremental" ? ("incrementalRead" as const) : ("fullRead" as const)
		const turn = {
			role,
			inspectionKind,
			litellmApiKey,
			prompts,
			tools,
			pass,
			isLastStep,
			signal,
			isCombinedSubjectRead,
		}
		const prices = await readInspectionModelPrices(inspectionKind, role)
		const step = pass.step + 1
		await withInspectionStep(
			"finder",
			async () => {
				// a turn that exhausts its request retries starts its session again, keeping the findings so far
				const message = await sendInspectionFindingPassTurn(turn)
				if (!message) {
					const failedPass = { ...pass, step, ending: { status: "partial" as const, riskPlaces: [] } }
					const continuedPass = await continueSession(failedPass)
					pass = advanceInspectionSubject({ ...sessionSubjects, pass: continuedPass, message: null, resultBytes: 0 })
					await savePass(pass, 0)
					return
				}

				// count each received turn even if its answer is refused or truncated
				const stepDollars = inspectModelCost(message.usage, prices)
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
					runToolUses(toolUses, tools, fenceToolResult, measurements)
				const answeredPass = toAnsweredPass({ pass, message, isLastStep, answerToolUses })
				pass = await continueSession({ ...answeredPass, findings: reportedInspectionFindings })

				// the pass's next session or partition, saved with what the step cost
				const resultBytes = measurements.reduce((sum, result) => sum + result.resultBytes, 0)
				pass = advanceInspectionSubject({ ...sessionSubjects, pass, message, resultBytes })
				await recordInspectionTools(measurements)
				await savePass(pass, stepDollars)
			},
			step,
			isCombinedSubjectRead ? "incremental" : subject,
		)
	}
	return pass
}

// the most bytes an incremental read's files may hold for its subjects to share one session
const MAX_COMBINED_SUBJECT_READ_BYTES = 64 * 1024

// Small incremental reads share an evidence window across subjects. Full reads isolate each subject.
function shouldCombineInspectionSubjects(
	mode: InspectionFinderOptions["readMode"],
	map?: InspectionRepositoryMap,
): boolean {
	const mapBytes = map?.files.reduce((byteSum, mapFile) => byteSum + mapFile.bytes, 0) ?? 0
	return mode === "incremental" && !!map && mapBytes <= MAX_COMBINED_SUBJECT_READ_BYTES
}

// the pass after a turn: a refusal ends the session, a tool call before the last step is answered, a paused turn goes
// on, and any other message is the final one, which ends the session with its risk places
function toAnsweredPass({
	pass,
	message,
	isLastStep,
	answerToolUses,
}: {
	pass: InspectionFindingPassCheckpoint
	message: Anthropic.Beta.BetaMessage
	isLastStep: boolean
	answerToolUses: (toolUses: Anthropic.Beta.BetaToolUseBlock[]) => Anthropic.Beta.BetaMessageParam
}): InspectionFindingPassCheckpoint {
	// a refusal ends the session
	const toolUses = message.content.filter((block) => block.type === "tool_use")
	if (message.stop_reason === "refusal") {
		return { ...pass, ending: { status: "refused", riskPlaces: [] } }
	}

	// a truncated turn can hold incomplete tool arguments or JSON, so retry from the last complete exchange once
	if (message.stop_reason === "max_tokens") {
		const completeMessages = pass.messages.slice(0, -1)
		if (isLastStep) {
			return { ...pass, messages: completeMessages, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}

		// a second truncation ends the session as partial, which starts it again in a fresh conversation
		if (pass.isRetryingTruncatedTurn) {
			return { ...pass, messages: completeMessages, ending: { status: "partial", riskPlaces: [] } }
		}
		return { ...pass, isRetryingTruncatedTurn: true, messages: completeMessages }
	}

	// a complete turn's tool calls are answered before the last step
	pass = { ...pass, isRetryingTruncatedTurn: false }
	if (toolUses.length && !isLastStep) {
		return { ...pass, messages: [...pass.messages, answerToolUses(toolUses)] }
	}

	// a paused turn goes on, and a final message ends the pass
	if (message.stop_reason === "pause_turn" || message.stop_reason === "compaction") {
		return pass
	}
	return { ...pass, ending: { status: isLastStep ? "stoppedAtBudget" : "finished", riskPlaces: toRiskPlaces(message) } }
}

// the report tool: a verified report is added to the pass, and a refused one returns its reason to correct
function toReportTool(
	inspectionKind: InspectionKind,
	snapshotFiles: Map<string, string>,
	addInspectionFinding: (inspectionFinding: VerifiedInspectionFinding) => void,
): InspectionTool {
	return toInspectionTool({
		name: "reportInspectionFinding",
		description: "Records one finding. Code checks it against the snapshot and returns why it was refused, if it was.",
		inputSchema: toFindingReportSchema(inspectionKind),
		run: (report) => {
			const verification = verifyInspectionFinding({ inspectionKind, report, snapshotFiles })
			if (verification.status === "refused") {
				return { text: verification.reason, isError: true }
			}
			addInspectionFinding(verification.inspectionFinding)
			return { text: "Recorded.", isError: false }
		},
	})
}

// the risk places of the final message's JSON object. a message with none, or one that does not parse, names none
function toRiskPlaces(message: Anthropic.Beta.BetaMessage): RiskPlace[] {
	// the object between the text's first opening brace and its last closing one
	const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
	const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)

	// a final message that does not parse is reported by its error's name, because the message may quote its text
	try {
		return finalMessage.parse(JSON.parse(jsonText)).riskPlaces ?? []
	} catch (error) {
		reportErrorName(error, "inspection", { read: "finalMessage" })
		return []
	}
}

// Share the session loop while keeping each possible finding in its subject.
async function collectInspectionFindingCandidates(
	{ readInspectionFindingCandidates }: InspectionFindingPass,
	snapshotFiles: Map<string, string>,
	map?: InspectionRepositoryMap,
): Promise<ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]> | undefined> {
	return readInspectionFindingCandidates
		? Map.groupBy(
				await readInspectionFindingCandidates(snapshotFiles),
				(inspectionFindingCandidate) => inspectionFindingCandidate.subject,
			)
		: map
			? runPerformanceStaticChecks(snapshotFiles, map)
			: undefined
}
