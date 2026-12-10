// Performance and Code Quality share a checkpointed pass over the selected snapshot.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KINDS,
	INSPECTION_SUBJECT_NAMES,
	type InspectionSubject,
} from "@carlnotes/contracts/inspections"
import { inspectModelCost } from "@carlnotes/models/budget"
import { recordInspectionTools, withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { type Anthropic, INSPECTION_OUTPUT_TOKENS, readInspectionModelPrices } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { fenceRepositoryText, toToolResultFence, writePrompt } from "@carlnotes/models/prompts/write"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import {
	addInspectionFindingTurnUsage,
	type InspectionFindingPassPrompts,
	sendInspectionFindingPassTurn,
} from "./inspectionFindingTurn"
import {
	buildInspectionMap,
	type InspectionRepositoryMap,
	inspectionDirectory,
	readModuleIndex,
} from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { type InspectionFindingCandidate, runPerformanceStaticChecks } from "./inspectionStaticChecks"
import { readQualityInspectionFindingCandidates } from "./qualityReader"
import { type RiskPlace, riskPlace } from "./readInspectionArchitecture"
import { type InspectionContext, toInspectionContextText } from "./readInspectionContext"
import { createSnapshotReadTools, type InspectionTool, runToolUses, toInspectionTool } from "./snapshotReadTools"
import {
	inspectionFindingReport,
	qualityFindingReport,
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
	const isQualityInspection = inspectionKind === "quality"
	const inspectionFindingCandidatesBySubject = await collectInspectionFindingCandidates(
		isQualityInspection,
		snapshotFiles,
		map,
	)
	const combined = combineIncrementalSubjects(options.readMode, map)
	const prompts = await buildInspectionFindingPassPrompts({ ...options, map })
	const { template: subjectTemplate } = await fetchPromptTemplate(
		isQualityInspection ? "read-quality-subject" : "read-inspection-subject",
	)
	let pass = options.pass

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

	// one step at a time until the pass ends. the step at the Budget may call no tool
	while (!pass.ending) {
		signal?.throwIfAborted()
		const subject = pass.subjectIndex === undefined ? undefined : inspectionSubjects[pass.subjectIndex]
		if (!pass.messages.length) {
			startEvidenceWindow()
			const task = subject
				? subjectTask(
						pass,
						subject,
						combined,
						inspectionFindingCandidatesBySubject,
						subjectTemplate,
						inspectionSubjects,
					)
				: prompts.taskLine
			pass = { ...pass, messages: [{ role: "user", content: task }] }
		}
		const isLastStep = pass.spentDollars >= pass.budgetDollars
		const role = options.readMode === "incremental" ? ("incrementalRead" as const) : ("fullRead" as const)
		const turn = { role, inspectionKind, litellmApiKey, prompts, tools, pass, isLastStep, signal }
		const prices = await readInspectionModelPrices(inspectionKind, role)
		const step = pass.step + 1
		await withInspectionStep(
			"finder",
			async () => {
				const message = await sendInspectionFindingPassTurn(turn)
				const stepDollars = inspectModelCost(message.usage, prices)
				pass = {
					...pass,
					step: pass.step + 1,
					spentDollars: pass.spentDollars + stepDollars,
					messages: [...pass.messages, { role: "assistant", content: message.content }],
					usage: addInspectionFindingTurnUsage(pass.usage, message),
				}

				// the turn's tool calls answered or its ending, saved with what the step cost
				const measurements: { name: string; resultBytes: number }[] = []
				const answerToolUses = (toolUses: Anthropic.Beta.BetaToolUseBlock[]): Anthropic.Beta.BetaMessageParam =>
					runToolUses(toolUses, tools, fenceToolResult, measurements)
				pass = {
					...toAnsweredPass({ pass, message, isLastStep, answerToolUses }),
					findings: reportedInspectionFindings,
				}
				pass = advanceSubject(
					pass,
					message,
					measurements.reduce((sum, result) => sum + result.resultBytes, 0),
					combined,
					inspectionSubjects,
				)
				await recordInspectionTools(measurements)
				await savePass(pass, stepDollars)
			},
			step,
			combined ? "incremental" : subject,
		)
	}
	return pass
}

// Small incremental reads share an evidence window across subjects. Full reads isolate each subject.
function combineIncrementalSubjects(mode: InspectionFinderOptions["readMode"], map?: InspectionRepositoryMap): boolean {
	return mode === "incremental" && !!map && map.files.reduce((sum, file) => sum + file.bytes, 0) <= 32 * 1024
}

function finishSubjects(
	pass: InspectionFindingPassCheckpoint,
	ending: NonNullable<InspectionFindingPassCheckpoint["ending"]>,
	subjectIndex: number,
	combined: boolean,
	inspectionSubjects: readonly InspectionSubject[],
): InspectionFindingPassCheckpoint {
	const risks = [...(pass.completedRisks ?? []), ...ending.riskPlaces]
	// A completed subject is not a complete inspection when the budget ran out between subjects.
	const nextSubject = ending.status === "finished" ? subjectIndex + 1 : subjectIndex
	const unfinishedSubjects = combined && ending.status === "finished" ? [] : inspectionSubjects.slice(nextSubject)
	const status = unfinishedSubjects.length && ending.status === "finished" ? "stoppedAtBudget" : ending.status
	return { ...pass, unfinishedSubjects, ending: { ...ending, status, riskPlaces: risks } }
}

// Keep one cumulative spend and one verified fingerprint set across independent subject histories.
function advanceSubject(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
	resultBytes: number,
	combined: boolean,
	inspectionSubjects: readonly InspectionSubject[],
): InspectionFindingPassCheckpoint {
	const { subjectIndex, ending } = pass
	if (subjectIndex === undefined) {
		return pass
	}
	if (ending) {
		if (
			combined ||
			ending.status !== "finished" ||
			subjectIndex + 1 >= inspectionSubjects.length ||
			pass.spentDollars >= pass.budgetDollars
		) {
			return finishSubjects(pass, ending, subjectIndex, combined, inspectionSubjects)
		}
		return {
			...pass,
			subjectIndex: subjectIndex + 1,
			partition: 0,
			coveredPaths: [],
			indexLookups: [],
			completedRisks: [...(pass.completedRisks ?? []), ...ending.riskPlaces],
			messages: [],
			ending: null,
		}
	}

	return nextPartition(pass, message, resultBytes)
}
function trackEvidence(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
): InspectionFindingPassCheckpoint {
	const covered = new Set(pass.coveredPaths)
	const lookups = new Set(pass.indexLookups)
	for (const block of message.content) {
		if (block.type === "tool_use" && block.name === "readMap") {
			const lookup = block.input as { prefix?: string; start?: number }
			if (lookup.prefix) {
				lookups.add(`${lookup.prefix}#${lookup.start ?? 0}`)
			}
		}
		if (block.type !== "tool_use" || block.name !== "readFile") {
			continue
		}
		const file = (block.input as { path?: unknown })?.path
		if (typeof file === "string") {
			covered.add(file)
		}
	}
	const next = { ...pass, coveredPaths: [...covered], indexLookups: [...lookups].slice(-60) }

	return next
}

function subjectTask(
	pass: InspectionFindingPassCheckpoint,
	subject: InspectionSubject,
	combined: boolean,
	inspectionFindingCandidatesBySubject:
		| ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>
		| undefined,
	subjectTemplate: string,
	inspectionSubjects: readonly InspectionSubject[],
): string {
	const subjects = combined ? inspectionSubjects : [subject]
	return writePrompt(
		subjectTemplate,
		{
			coverage: JSON.stringify({
				inspectionFindingCandidates: subjects.flatMap(
					(subject) =>
						inspectionFindingCandidatesBySubject
							?.get(subject)
							?.filter((inspectionFindingCandidate) => !pass.coveredPaths?.includes(inspectionFindingCandidate.path))
							.slice(0, 100) ?? [],
				),
				partition: pass.partition ?? 0,
				previousLookups: pass.indexLookups ?? [],
				files: pass.coveredPaths ?? [],
				reports: inspectionSubjects.includes("structure")
					? pass.findings.map((inspectionFinding) => [
							inspectionFinding.filePath,
							inspectionFinding.symbolName,
							inspectionFinding.findingType,
							inspectionFinding.mechanism,
						])
					: pass.findings
							.filter((inspectionFinding) => subjects.includes(inspectionFinding.subject))
							.map((inspectionFinding) => [inspectionFinding.filePath, inspectionFinding.symbolName]),
			}),
		},
		{ subject: subjects.map((subject) => INSPECTION_SUBJECT_NAMES[subject]).join(", ") },
	)
}
function nextPartition(
	pass: InspectionFindingPassCheckpoint,
	message: Anthropic.Beta.BetaMessage,
	resultBytes: number,
): InspectionFindingPassCheckpoint {
	// Reported input already includes the cached prefix. Count each new tool byte as at most one token.
	const usage = message.usage
	const used =
		usage.input_tokens +
		(usage.cache_creation_input_tokens ?? 0) +
		(usage.cache_read_input_tokens ?? 0) +
		usage.output_tokens
	const next = trackEvidence(pass, message)
	if (used + resultBytes + INSPECTION_OUTPUT_TOKENS + 4096 < 240000) {
		return next
	}
	return { ...next, partition: (pass.partition ?? 0) + 1, messages: [] }
}

// the pass after a turn: a refusal ends it, a tool call before the last step is answered, a paused turn goes on, and
// any other message is the final one, which ends it with its risk places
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
	// a refusal ends the pass, and a tool call before the last step is answered
	const toolUses = message.content.filter((block) => block.type === "tool_use")
	if (message.stop_reason === "refusal") {
		return { ...pass, ending: { status: "refused", riskPlaces: [] } }
	}
	// A truncated turn can contain incomplete tool arguments or JSON. Retry from the last complete exchange.
	if (message.stop_reason === "max_tokens") {
		const completeMessages = pass.messages.slice(0, -1)
		if (isLastStep || pass.isRetryingTruncatedTurn) {
			return { ...pass, messages: completeMessages, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}
		return { ...pass, isRetryingTruncatedTurn: true, messages: completeMessages }
	}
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

// the system prompt, then the context and the field notes fenced under the pass's nonce with the cache breakpoint, the
// task line, and the compaction's instructions
async function buildInspectionFindingPassPrompts({
	inspectionKind,
	snapshotFiles,
	context,
	modulePaths,
	fieldNotes = [],
	map,
	pass,
}: Pick<
	InspectionFinderOptions,
	"inspectionKind" | "snapshotFiles" | "context" | "modulePaths" | "fieldNotes" | "pass"
> & {
	map?: InspectionRepositoryMap
}): Promise<InspectionFindingPassPrompts> {
	// the fragments, the system prompt, and the field notes block, empty for a Topic with none
	const [taskLine, compaction, { prompt: systemPrompt }, fieldNotesBlock] = await Promise.all([
		loadPromptFragment(inspectionKind === "quality" ? "inspection-quality-task" : "inspection-performance-task"),
		loadPromptFragment("inspection-finding-pass-compaction"),
		buildInspectionFindingsPrompt(modulePaths, inspectionKind),
		writeInspectionFieldNotesBlock(fieldNotes, pass.nonce),
	])

	// the context with the field notes as its own block, which the breakpoint closes with the system prompt before it
	const contextBlocks = [
		inspectionKind === "quality"
			? fenceRepositoryText(JSON.stringify(readInspectionRulebook(snapshotFiles).slice(0, 20)), pass.nonce)
			: "",
		toInspectionContextText(context, pass.nonce),
		fieldNotesBlock,
		map ? fenceRepositoryText(inspectionDirectory(map), pass.nonce) : "",
		taskLine,
	]
	const contextText = contextBlocks.filter(Boolean).join("\n\n")
	const system: Anthropic.Beta.BetaTextBlockParam[] = [
		{ type: "text", text: systemPrompt },
		{ type: "text", text: contextText, cache_control: { type: "ephemeral" } },
	]
	return { system, taskLine, compaction }
}

/**
 * Builds the finding pass's system prompt, with the module paths fenced below its instructions and the task last.
 */
export async function buildInspectionFindingsPrompt(
	modulePaths: string[] | null,
	inspectionKind: InspectionKind = "performance",
): Promise<BuiltPrompt> {
	const [{ template, name, registryPrompt }, inspectionHotPathBlock] = await Promise.all([
		fetchPromptTemplate(
			inspectionKind === "quality" ? "inspection-quality-findings" : "inspection-performance-findings",
		),
		loadPromptFragment("inspection-hot-path"),
	])
	const prompt = writePrompt(
		template,
		{ modulePaths: modulePaths?.join("\n") || "none" },
		{
			inspectionHotPathBlock,
			checks: INSPECTION_KINDS[inspectionKind].findingTypes
				.map((findingType) => `${findingType} (${FINDING_TYPE_SUBJECTS[findingType]})`)
				.join(", "),
		},
	)
	return { prompt, name, registryPrompt }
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
		inputSchema: inspectionKind === "quality" ? qualityFindingReport : inspectionFindingReport,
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
	isQualityInspection: boolean,
	snapshotFiles: Map<string, string>,
	map?: InspectionRepositoryMap,
): Promise<ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]> | undefined> {
	return isQualityInspection
		? Map.groupBy(
				await readQualityInspectionFindingCandidates(snapshotFiles),
				(inspectionFindingCandidate) => inspectionFindingCandidate.subject,
			)
		: map
			? runPerformanceStaticChecks(snapshotFiles, map)
			: undefined
}
